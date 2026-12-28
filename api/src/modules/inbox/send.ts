import type { PluginJobDelivery } from '@erxes/core-contract';
import { and, eq, not, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { SEND_ATTEMPTS } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { conversations, type DELIVERY_STATUSES, integrations, messages } from '#/db/inbox.ts';
import { logger } from '#/logger.ts';
import { AccountRefused, SendRejected, SendUnconfirmed } from '../integrations/provider.ts';
import { ProviderRefused } from '../integrations/providerApi.ts';
import { ADAPTERS, type Adapter } from './adapters.ts';
import { handToPerson } from './operator.ts';
import { overdue } from './post.ts';
import { signalConversations } from './shared.ts';

const Payload = z.object({ messageId: z.string() });

const outgoingOf = (orgId: string, messageId: string) =>
  withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({
        message: {
          id: messages.id,
          content: messages.content,
          html: messages.html,
          attachments: messages.attachments,
          blocks: messages.blocks,
          userId: messages.userId,
          providerData: messages.providerData,
          deliveryStatus: messages.deliveryStatus,
        },
        conversation: {
          id: conversations.id,
          externalId: conversations.externalId,
          customerId: conversations.customerId,
        },
        integration: { id: integrations.id, kind: integrations.kind, config: integrations.config },
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
      .where(eq(messages.id, messageId));

    return row;
  });

/**
 * Takes the queued reply for this attempt as `sending`, and returns what its provider stored on
 * it as of the claim, or nothing when another attempt has it or it is overdue, which a member
 * already sees as failed. The claim starts the attempt's own `SEND_DEADLINE`, so a slow send
 * never reads as failed, and offers Send again, while it may still go through. An attempt sends
 * from this, not from a read before the claim, which another attempt may have outdated since.
 */
const claim = (orgId: string, messageId: string) =>
  withOrg(orgId, async (tx) => {
    const [claimed] = await tx
      .update(messages)
      .set({
        deliveryStatus: 'sending',
        queuedAt: sql`now()`,
        providerData: sql`${messages.providerData} - 'ackRefused'`,
      })
      .where(and(eq(messages.id, messageId), eq(messages.deliveryStatus, 'queued'), not(overdue)))
      .returning({ providerData: messages.providerData });

    return claimed;
  });

/** Changes the reply's delivery, only while it is `from` when that is given, and says so. */
const settle = (
  orgId: string,
  messageId: string,
  conversation: { id: string; customerId: string },
  change: {
    deliveryStatus: Exclude<(typeof DELIVERY_STATUSES)[number], 'sending'>;
    externalId?: string | null;
    providerData?: SQL;
  },
  from?: 'sending',
  settled?: Adapter['settled'],
  error?: unknown,
) =>
  withOrg(orgId, async (tx) => {
    const updated = await tx
      .update(messages)
      .set(change)
      .where(and(eq(messages.id, messageId), from ? eq(messages.deliveryStatus, from) : undefined));

    if (updated.rowCount) await settled?.(tx, orgId, messageId, error);
    await signalConversations(tx, orgId, [conversation]);
  });

/**
 * The reply's provider data without the parts sent so far and the message it forwards, and null
 * when nothing else is left. A sent reply drops them, so the next reply never takes it for the
 * message it answers, and an edited one drops them, so Send again sends the edited text too.
 */
export const withoutParts = sql`nullif(${messages.providerData} - 'parts' - 'forward', '{}'::jsonb)`;

/** Keeps the provider's ids of the parts of the reply sent so far, for an attempt after this. */
const recordParts = (orgId: string, messageId: string) => (sent: string[]) =>
  withOrg(orgId, async (tx) => {
    await tx
      .update(messages)
      .set({
        providerData: sql`coalesce(${messages.providerData}, '{}'::jsonb) || ${JSON.stringify({ parts: sent })}::jsonb`,
      })
      .where(eq(messages.id, messageId));
  });

/**
 * A bot message, such as a core agent's answer, that never reached the customer: a person takes
 * the conversation, as when the agent gives no answer. One the bot no longer answers stays as it is.
 */
const handOffUnsent = (orgId: string, conversationId: string) =>
  withOrg(orgId, async (tx) => {
    const [conversation] = await tx
      .select({
        id: conversations.id,
        customerId: conversations.customerId,
        operator: conversations.operator,
      })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .for('update');

    if (conversation?.operator !== 'bot') return;

    logger.warn(
      { orgId, conversationId },
      'bot message not delivered; a person takes the conversation',
    );
    await handToPerson(tx, orgId, [conversation]);
  });

/**
 * Sends one queued reply through its integration's adapter, outside any transaction, and marks it
 * sent with the provider's id. Each attempt first claims the reply, so two attempts at once never
 * both send it. A send the provider refused goes back to the queue and throws, so core tries
 * again, sending only the parts the provider didn't take; after the last attempt, or once the
 * provider refused the account's token, the reply is marked failed, and a bot message's
 * conversation goes to a person.
 *
 * An attempt that finds the reply claimed and unsettled can't know whether it reached the
 * customer: the earlier attempt died, or saved nothing after the provider took it. It marks the
 * reply failed, so a member sees Not delivered and decides, rather than the customer getting it
 * twice. An attempt still running when that happens marks it sent once the provider answers.
 */
export const sendReply = async (job: PluginJobDelivery) => {
  const { messageId } = Payload.parse(job.payload);
  const row = await outgoingOf(job.orgId, messageId);

  if (row?.message.deliveryStatus === 'sending')
    return settle(job.orgId, messageId, row.conversation, { deliveryStatus: 'failed' }, 'sending');

  const claimed = row?.message.deliveryStatus === 'queued' && (await claim(job.orgId, messageId));

  if (!row || !claimed) return;

  const { send, settled } = ADAPTERS.get(row.integration.kind) ?? {};

  if (!send) return settle(job.orgId, messageId, row.conversation, { deliveryStatus: 'sent' });

  const outgoing = { ...row, message: { ...row.message, providerData: claimed.providerData } };
  let externalId: string | null;

  try {
    const deliver = await withOrg(job.orgId, (tx) => send(tx, outgoing));

    ({ externalId } = await deliver(recordParts(job.orgId, messageId)));
  } catch (error) {
    logger.error(
      {
        err: error,
        orgId: job.orgId,
        conversationId: row.conversation.id,
        messageId,
        kind: row.integration.kind,
        attempt: job.attempt,
      },
      'reply send failed',
    );

    // The account is broken until a member repairs it, so another try would fail the same way.
    const refused = error instanceof AccountRefused || error instanceof SendRejected;
    const acknowledgment = Boolean(claimed.providerData?.acknowledgmentFor);

    const declined =
      error instanceof ProviderRefused &&
      error.status >= 400 &&
      error.status < 500 &&
      error.code !== undefined;

    const uncertain = error instanceof SendUnconfirmed || (acknowledgment && !declined && !refused);
    const last = refused || uncertain || job.attempt >= SEND_ATTEMPTS;

    await settle(
      job.orgId,
      messageId,
      row.conversation,
      {
        deliveryStatus: last ? 'failed' : 'queued',
        ...(acknowledgment &&
          last &&
          !uncertain && {
            providerData: sql`${messages.providerData} || '{"ackRefused":true}'::jsonb`,
          }),
      },
      'sending',
      last ? settled : undefined,
      error,
    );

    if (last && row.message.userId === null) await handOffUnsent(job.orgId, row.conversation.id);

    if (refused || uncertain) return;

    throw error;
  }

  await settle(
    job.orgId,
    messageId,
    row.conversation,
    {
      deliveryStatus: 'sent',
      externalId,
      providerData: withoutParts,
    },
    undefined,
    settled,
  );
};
