import { type PluginJobDelivery, PluginAgentApprovalRequested } from '@erxes/core-contract';
import { type DeliveredEvent, enqueueJob } from '@erxes/plugin-sdk';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { core, INBOX_NOTIFICATIONS, JOBS, OWN_AGENT_EVENTS } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { messages } from '#/db/inbox.ts';
import { channelMembers } from '#/db/schema.ts';
import { logger } from '#/logger.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { notifyMembers } from '../notify.ts';
import { conversationOf } from './agent.ts';
import { approvalsOf } from './agentApprovals.ts';
import { handToPerson } from './operator.ts';
import { conversationLink, signalMembers } from './shared.ts';

/** Core lists at most this many members at a time. */
const MEMBERS_MAX = 100;

const Expiry = z.object({
  conversationId: z.string(),
  agentId: z.string(),
  approvalId: z.string(),
  summary: z.string(),
});

/**
 * The channel's members who may answer the agent, or the organisation's owners when none of them
 * may: an owner opens any conversation by its link.
 */
const approversOf = async (orgId: string, memberIds: string[]) => {
  const { users } = core.forOrg(orgId);

  const { data: approvers } =
    memberIds.length > 0
      ? await users.list({
          ids: memberIds.slice(0, MEMBERS_MAX).join(','),
          isActive: true,
          permission: PERMISSIONS.agentApprove,
          limit: MEMBERS_MAX,
        })
      : { data: [] };

  const { data } =
    approvers.length > 0
      ? { data: approvers }
      : await users.list({ role: 'owner', isActive: true, limit: MEMBERS_MAX });

  return data.map(({ id }) => id);
};

/**
 * The agent asks a person before it acts: the inbox shows its request, the members who may answer
 * hear of it, and a job looks after it once its time is up.
 */
export const onAgentRequest = async ({ type, organizationId: orgId, data }: DeliveredEvent) => {
  if (type !== OWN_AGENT_EVENTS.approvalRequested) return;

  const asked = PluginAgentApprovalRequested.parse(data.payload);
  const { approvalId, instance: agentId, conversation: conversationId, summary } = asked;

  const members = await withOrg(orgId, async (tx) => {
    const conversation = await conversationOf(tx, { agentId, key: conversationId });

    if (!conversation) return null;

    await signalMembers(tx, orgId, [conversationId]);
    await enqueueJob(tx, {
      orgId,
      name: JOBS.agentApprovalExpired.name,
      runAt: new Date(asked.expiresAt),
      payload: { conversationId, agentId, approvalId, summary },
      dedupeKey: `agent-approval:${approvalId}`,
    });

    return tx
      .select({ userId: channelMembers.userId })
      .from(channelMembers)
      .where(eq(channelMembers.channelId, conversation.channelId))
      .orderBy(channelMembers.userId);
  });

  if (!members) return;

  await notifyMembers(orgId, {
    kind: INBOX_NOTIFICATIONS.approval,
    title: 'An AI agent asks for your approval',
    body: summary,
    link: conversationLink(conversationId),
    userIds: await approversOf(
      orgId,
      members.map(({ userId }) => userId),
    ),
    dedupeKey: `agent-approval:${approvalId}`,
  });
};

/**
 * Nobody answered the agent in time, so nothing was done: a person takes the conversation, whose
 * customer still waits, and an internal note says why. It takes the request's id, so a retry adds
 * nothing. An agent that only drafts leaves the conversation where it is, with people.
 */
export const endAgentRequest = async ({ orgId, payload }: PluginJobDelivery) => {
  const { conversationId, agentId, approvalId, summary } = Expiry.parse(payload);
  const asked = await approvalsOf(orgId, agentId, conversationId);

  if (asked.find(({ id }) => id === approvalId)?.status !== 'expired') return;

  await withOrg(orgId, async (tx) => {
    const conversation = await conversationOf(tx, { agentId, key: conversationId });

    await signalMembers(tx, orgId, [conversationId]);

    if (conversation?.mode !== 'autopilot' || conversation.operator !== 'bot') return;

    await tx
      .insert(messages)
      .values({
        id: approvalId,
        orgId,
        conversationId,
        content: `Nobody answered the agent in time, so it did nothing: ${summary}`,
        internal: true,
      })
      .onConflictDoNothing();
    await handToPerson(tx, orgId, [conversation]);
  });

  logger.info({ orgId, agentId, conversationId, approvalId }, "an agent's request expired");
};
