import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { answeredBy } from '#/test/agents.ts';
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

const orgOf = () => `org-link-${randomUUID()}`;

describe('a linked AI employee', () => {
  it('belongs to this organisation and keeps its instructions in core', async () => {
    const orgId = orgOf();
    const { owner } = await setUp(orgId);
    const stranger = await setUp(orgOf());
    const employee = { id: randomUUID(), name: 'Seller' };
    core.agents.set(orgId, employee);
    const input = { coreAgentId: employee.id };
    await expect(stranger.owner.agents.link(input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const linked = await owner.agents.link(input);
    expect(linked).toMatchObject({
      ...input,
      name: employee.name,
      instructions: '',
      knowledge: [],
    });
    expect(await owner.agents.list({})).toMatchObject([input]);
    await expect(owner.agents.link(input)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      owner.agents.update({ id: linked.id, instructions: 'Hello' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('submits, receives answers, reads runs and restarts through the employee', async () => {
    const orgId = orgOf();
    const { owner, teammate, id: integrationId, token } = await setUp(orgId);
    const employee = { id: randomUUID(), name: 'Seller' };
    core.agents.set(orgId, employee);
    const linked = await owner.agents.link({ coreAgentId: employee.id });
    const pick = { id: integrationId, agentId: linked.id };
    const { reviewed } = await owner.integrations.reviewAgent(pick);
    await owner.integrations.setAgent({ ...pick, reviewed });
    const first = await send(token, 'Do you ship?');
    const id = first.conversationId;
    expect(core.submitted.at(-1)).toEqual({
      id: employee.id,
      key: id,
      text: 'Do you ship?',
      requestId: first.id,
    });
    expect((await teammate.conversations.agentRuns({ id })).runs).toHaveLength(1);
    await coreEvent(orgId, 'core.agent.finished', {
      agentId: employee.id,
      plugin: 'frontline',
      key: id,
      answer: 'We do.',
      blocks: [],
    });
    expect((await teammate.conversations.get({ id })).content).toBe('We do.');
    await teammate.conversations.restartAgent({ id });
    expect(core.restarted.at(-1)).toEqual({ id: employee.id, key: id });
  });
});

describe('an agent with a portal', () => {
  it('acts for the customer who signed in, whoever they are merged into, and no one else', async () => {
    const orgId = orgOf();
    const { owner, teammate, id: integrationId, key, signed, token } = await setUp(orgId);
    const instance = await answeredBy(owner, integrationId);

    /** Whom core is told the agent acts for in conversation `id`. */
    const actsFor = async (conversation: string) => {
      const request = { orgId, key: 'customer', instance, conversation };
      const signature = await tokens.agent(JSON.stringify(request), orgId);
      const { body } = await api.post('/agents/customer/setup', request, signature);

      return z.object({ customerId: z.string().nullable() }).parse(body).customerId;
    };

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
