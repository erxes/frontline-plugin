import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { moveCoreAgents } from '#/modules/agents/copy.ts';
import { searchKnowledge } from '#/modules/agents/search.ts';
import { answeredBy, answeredByCore } from '#/test/agents.ts';
import { fakeCoreSessions } from '#/test/session.ts';
import { core } from './standIns.ts';
import { api, connect, coreEvent, send, setUp, write } from './visitors.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

let tokens: Awaited<ReturnType<typeof fakeCoreSessions>>;

beforeAll(async () => {
  tokens = await fakeCoreSessions();
});

/** An agent made in core, named after its part in the test. */
const coreAgent = (name: string, inTeam: boolean) => ({
  id: randomUUID(),
  name,
  instructions: `You are ${name}.`,
  provider: null,
  model: null,
  web: false,
  portalId: null,
  createdBy: 'user-admin',
  inTeam,
  memory: true,
});

const skill = (name: string, instructions: string) => ({
  name,
  description: `When to use ${name}`,
  instructions,
});

const orgOf = () => `org-copy-${randomUUID()}`;

describe('an agent made in core', () => {
  it('is copied once, with every knowledge base, and the team’s changes to it stay', async () => {
    const orgId = orgOf();
    const { owner, id: integrationId } = await setUp(orgId);
    const help = await owner.knowledgebase.topics.create({ title: 'Help center' });
    const answering = coreAgent('Answering employee', true);
    const seller = coreAgent('Seller', false);

    core.agents = [answering, seller, coreAgent('Accountant', true)];
    await answeredByCore(orgId, integrationId, answering.id);
    await moveCoreAgents(orgId);

    const names = async () => (await owner.agents.list({})).map(({ name }) => name).toSorted();

    expect(await names()).toEqual(['Answering employee', 'Seller']);
    expect(await owner.agents.get({ id: answering.id })).toMatchObject({
      instructions: 'You are Answering employee.',
      knowledge: [{ topicId: help.id }],
    });

    await owner.agents.update({ id: answering.id, name: 'Helper' });
    await owner.agents.remove({ id: seller.id });
    await owner.knowledgebase.topics.create({ title: 'Staff' });
    await moveCoreAgents(orgId);

    expect(await names()).toEqual(['Helper']);
    expect((await owner.agents.get({ id: answering.id })).knowledge).toHaveLength(1);
    expect(await owner.integrations.get({ id: integrationId })).toMatchObject({
      agentId: answering.id,
    });
  });

  it('brings what the team taught it once, the part that does not fit as its own article', async () => {
    const orgId = orgOf();
    const { owner } = await setUp(orgId);
    const seller = coreAgent('Seller', false);
    const forgetful = { ...coreAgent('Forgetful', false), memory: false };
    const own = await owner.agents.create({ name: 'Ours', instructions: 'Ours alone.' });

    core.agents = [seller, forgetful];
    core.skills[seller.id] = [
      skill('own-brand', 'Speak of our brand alone.'),
      skill('price-list', `Delivery to Khovd takes nine days. ${'Prices. '.repeat(1400)}`),
      skill('tone', 'Be warm.'),
    ];
    core.memories[seller.id] = [
      { content: 'The shop opens at ten.', customerId: null },
      { content: 'Ann likes blue.', customerId: 'customer-ann' },
    ];
    core.memories[forgetful.id] = [{ content: 'Turned off.', customerId: null }];

    core.down = true;
    await expect(moveCoreAgents(orgId)).rejects.toThrow('core is down');
    core.down = false;
    await owner.agents.update({ id: seller.id, instructions: 'You sell shoes.' });
    await moveCoreAgents(orgId);

    const moved = await owner.agents.get({ id: seller.id });

    expect(moved.instructions).toBe(
      [
        'You sell shoes.',
        '## Remember\n- The shop opens at ten.',
        '## own-brand\nWhen to use own-brand\n\nSpeak of our brand alone.',
        '## tone\nWhen to use tone\n\nBe warm.',
      ].join('\n\n'),
    );
    expect(moved.knowledge).toMatchObject([
      { title: 'What Seller was taught', articleStatus: 'publish' },
    ]);

    const [passage] = await searchKnowledge(orgId, seller.id, 'Khovd delivery');

    expect(passage?.text).toContain('nine days');
    expect(passage?.url).toBe(null);
    expect((await owner.agents.get({ id: forgetful.id })).instructions).toBe('You are Forgetful.');

    await owner.agents.update({ id: seller.id, instructions: 'You sell hats.' });
    await moveCoreAgents(orgId);

    expect(await owner.agents.get({ id: seller.id })).toMatchObject({
      instructions: 'You sell hats.',
      knowledge: [{}],
    });
    expect((await owner.agents.get({ id: own.id })).instructions).toBe('Ours alone.');
  });

  it('answers through core until it is copied, and through frontline from then on', async () => {
    const orgId = orgOf();
    const { owner, teammate, id: integrationId, token } = await setUp(orgId);
    const agent = coreAgent('Seller', false);

    await answeredByCore(orgId, integrationId, agent.id);
    core.agents = null;
    await moveCoreAgents(orgId);

    const first = await send(token, 'Do you ship?');
    const id = first.conversationId;
    const { customerId } = await teammate.conversations.get({ id });
    const toCore = { id: agent.id, key: id, text: 'Do you ship?', requestId: first.id };

    expect(core.submitted.at(-1)).toEqual(toCore);
    expect((await teammate.conversations.agentRuns({ id })).runs).toHaveLength(1);

    // The member may change how long it waits while it is core's.
    await owner.integrations.setAgent({ id: integrationId, takeBackMinutes: 60 });

    // It answers after the copy, the message it got before.
    core.agents = [agent];
    await moveCoreAgents(orgId);
    await coreEvent(orgId, 'core.agent.finished', {
      agentId: agent.id,
      plugin: 'frontline',
      key: id,
      answer: 'We do.',
      blocks: [],
    });
    expect((await teammate.conversations.get({ id })).content).toBe('We do.');

    const second = await send(token, 'To Darkhan?', id);

    expect(core.submitted.at(-1)).toEqual({
      key: 'customer',
      instance: agent.id,
      conversation: id,
      text: 'To Darkhan?',
      requestId: second.id,
    });
    expect(customerId).not.toBe('customer-ann');
  });
});

const upTo50 = {
  procedure: 'shop:portal:refund',
  action: 'allow',
  limitAmount: 5000,
  limitCurrency: 'USD',
} as const;

/** What core is told of the agent `instance` in `conversation`, before each change it makes too. */
const setupOf = async (orgId: string, instance: string, conversation: string) => {
  const request = { orgId, key: 'customer', instance, conversation };
  const signature = await tokens.agent(JSON.stringify(request), orgId);

  return z
    .object({ customerId: z.string().nullable().optional(), actions: z.unknown() })
    .parse((await api.post('/agents/customer/setup', request, signature)).body);
};

describe('an agent with a portal', () => {
  it('acts for the customer who signed in, whoever they are merged into, and no one else', async () => {
    const orgId = orgOf();
    const { owner, teammate, id: integrationId, key, signed, token } = await setUp(orgId);
    const instance = await answeredBy(owner, integrationId);

    /** Whom core is told the agent acts for in conversation `id`. */
    const actsFor = async (conversation: string) =>
      (await setupOf(orgId, instance, conversation)).customerId;

    const hers = await write((await connect({ key, identity: signed() })).token, 'My order?');
    const stranger = await write(token, 'Hello?');

    // Without a portal there is nothing to act for a customer through.
    expect(await actsFor(hers)).toBe(null);

    await owner.agents.update({ id: instance, portalId: 'portal-1' });
    expect(await actsFor(hers)).toBe('customer-ann');
    expect(await actsFor(stranger)).toBe(null);

    const merged = { mergedIds: ['customer-ann'] };

    await coreEvent(orgId, 'core.customer.merged', merged, { subjectId: 'customer-anna' });
    expect(await actsFor(hers)).toBe('customer-anna');

    // Given back by a member: whoever writes now may not be signed in, so a person answers.
    await teammate.conversations.messages.create({ conversationId: hers, content: 'Hi Ann' });
    await write((await connect({ key, identity: signed() })).token, 'Thanks', hers);
    await teammate.conversations.setOperator({ ids: [hers], operator: 'bot' });
    expect((await teammate.conversations.get({ id: hers })).operator).toBe('person');
  });

  it('holds to its rules on autopilot, asks for all in shadow, and does nothing once a person has the chat', async () => {
    const orgId = orgOf();
    const { owner, teammate, token, id: integrationId } = await setUp(orgId);
    const agentId = await answeredBy(owner, integrationId);
    const id = await write(token, 'My money back?');
    const rulesIn = async (key: string) => (await setupOf(orgId, agentId, key)).actions;

    await owner.agents.update({ id: agentId, actionRules: [upTo50] });
    expect(await rulesIn(id)).toEqual({ test: false, otherwise: 'ask', rules: [upTo50] });
    expect(await rulesIn('try-member')).toMatchObject({ test: true, rules: [upTo50] });
    expect(await rulesIn('eval-run-case')).toMatchObject({ test: true });

    await owner.integrations.setAgent({ id: integrationId, mode: 'shadow' });
    expect(await rulesIn(id)).toMatchObject({ rules: [{ ...upTo50, action: 'ask' }] });
    await owner.integrations.setAgent({ id: integrationId, mode: 'autopilot' });

    await teammate.conversations.assign({ ids: [id], assigneeId: 'teammate' });
    expect(await rulesIn(id)).toEqual({ test: false, otherwise: 'never', rules: [] });
    expect(await rulesIn('gone')).toMatchObject({ otherwise: 'never' });

    await expect(
      owner.agents.update({ id: agentId, actionRules: [upTo50, upTo50] }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

describe('an agent deleted', () => {
  it('leaves its integrations to people', async () => {
    const orgId = orgOf();
    const { owner, id: integrationId, token } = await setUp(orgId);
    const agentId = await answeredBy(owner, integrationId);

    await expect(
      owner.integrations.setAgent({ id: integrationId, agentId: 'no-such-agent' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await owner.agents.remove({ id: agentId });

    expect((await owner.integrations.get({ id: integrationId })).agentId).toBe(null);

    await write(token, 'Anybody home?');
    expect(core.submitted.map(({ text }) => text)).not.toContain('Anybody home?');
  });
});
