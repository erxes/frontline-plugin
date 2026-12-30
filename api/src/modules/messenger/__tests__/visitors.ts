import { createHmac, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { serve } from '#/test/http.ts';
import { clientAs } from '#/test/member.ts';
import { core } from './standIns.ts';

export const messenger = serve('/api/public/messenger');
export const api = serve('/api');

const Connected = z.object({
  token: z.string(),
  identified: z.boolean(),
  conversations: z.array(z.looseObject({ id: z.string() })),
});

/** What `/connect` answers a visitor who sends `body`. */
export const connect = async (body: Record<string, unknown>) =>
  Connected.parse((await messenger.post('/connect', body)).body);

export const Sent = z.object({ id: z.string(), conversationId: z.string() });

/** The visitor's message, as the messenger answers it. */
export const send = async (token: string, content: string, conversationId?: string) =>
  Sent.parse((await messenger.post('/messages', { content, conversationId }, token)).body);

export const write = async (token: string, content: string, conversationId?: string) =>
  (await send(token, content, conversationId)).conversationId;

export const ann = { email: 'ann@example.com', firstName: 'Ann' };

/**
 * An owner, a channel with `teammate`, its messenger with an identity secret, Ann's earlier
 * conversation, written signed in, and an anonymous visitor.
 */
export const setUp = async (orgId: string) => {
  const owner = clientAs(orgId);
  const teammate = clientAs(orgId, [PERMISSIONS.inboxView, PERMISSIONS.channelView], 'teammate');
  const channel = await owner.channels.create({ name: 'Support', memberIds: ['teammate'] });

  const integration = await owner.integrations.create({
    channelId: channel.id,
    kind: 'messenger',
    name: 'Website',
  });

  const { id } = integration;
  const key = integration.publicKey;
  const { identitySecret } = await owner.integrations.messenger.rotateSecret({ id });

  /** Ann as her website signs her in, or with a signature of `value`. */
  const signed = (value = ann.email) => ({
    ...ann,
    hash: createHmac('sha256', identitySecret).update(value).digest('hex'),
  });

  const hers = await write((await connect({ key, identity: signed() })).token, 'My order?');

  return {
    owner,
    teammate,
    id,
    key,
    identitySecret,
    signed,
    hers,
    token: (await connect({ key })).token,
    ownerOf: async (conversation: string) =>
      (await teammate.conversations.get({ id: conversation })).customerId,
  };
};

/** Core delivers its event `type`, about the customer `subjectId` when it is about one. */
export const coreEvent = (
  orgId: string,
  type: string,
  payload: Record<string, unknown>,
  { id = randomUUID(), subjectId = null }: { id?: string; subjectId?: string | null } = {},
) => {
  const at = new Date().toISOString();

  const data = {
    id,
    source: 'core',
    type,
    version: 1,
    payload,
    summary: null,
    link: null,
    subjectId,
    subjectType: subjectId && 'customer',
    entityType: null,
    entityId: null,
    actorType: 'system',
    actorId: null,
    agentKeyId: null,
    occurredAt: at,
    createdAt: at,
  };

  return api.post(
    '/events',
    { id, type, organizationId: orgId, createdAt: at, data },
    'core-event',
  );
};

/** The agent of each organisation's messenger. */
export const agents = new Map<string, string>();

/** Core delivers its event `type` about the organisation's agent in conversation `conversation`. */
export const agentEvent = (
  orgId: string,
  id: string,
  type: string,
  conversation: string,
  rest: Record<string, unknown>,
) => {
  const instance = agents.get(orgId);
  const payload = { plugin: 'frontline', key: 'customer', instance, conversation, ...rest };

  return coreEvent(orgId, type, payload, { id });
};

/** The agent's `answer`, and the `blocks` it showed below it, in the conversation `key`. */
export const agentFinished = (
  orgId: string,
  eventId: string,
  key: string,
  answer: string,
  blocks: Record<string, unknown>[] = [],
) => agentEvent(orgId, eventId, 'core.plugin_agent.finished', key, { answer, blocks });

/** The agent asks to refund $70 in the conversation, as core keeps it and tells frontline. */
export const agentAsks = (orgId: string, conversation: string, id: string) => {
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString();

  const call = {
    procedure: 'shop:portal:refund',
    summary: 'Refund an order',
    amount: 7000,
    currency: 'USD',
    customerId: null,
    expiresAt,
  };

  core.approvals.push({
    ...call,
    id,
    key: 'customer',
    instance: agents.get(orgId) ?? '',
    conversation,
    input: { order: 'A1', amount: 7000, currency: 'USD' },
    status: 'waiting',
    reason: null,
    decidedBy: null,
    decidedAt: null,
    createdAt: new Date().toISOString(),
  });

  return agentEvent(orgId, `ev-${id}`, 'core.plugin_agent.approval_requested', conversation, {
    ...call,
    approvalId: id,
  });
};
