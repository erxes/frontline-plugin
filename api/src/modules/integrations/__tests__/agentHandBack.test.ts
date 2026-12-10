import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { SEND_ATTEMPTS } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { takeBackWaiting } from '#/modules/inbox/agentTakeBack.ts';
import { asked } from './standIns.ts';
import { answeredBy } from '#/test/agents.ts';
import { conversationWith, fakeProviders, graphApi, runQueued, serve } from './fakes.ts';
import { messagingWith, said } from './metaMessaging.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectMeta, deliver } = serve();
const messaging = messagingWith(deliver);

/** What frontline gave the agent in conversation `id`. */
const agentGot = (id: string) => asked.submitted.filter((each) => each.conversation === id);

/** `orgId`'s page, answered by an agent, and its integration. */
const withAgent = async (orgId: string) => {
  const { owner, integration } = await connectMeta(orgId, 'facebook');

  const agentId = await answeredBy(owner, integration.id);

  return { owner, integration, agentId };
};

/** psid-1's conversation with `orgId`'s page, which a member answered, so a person has it. */
const answeredByMember = async (orgId: string) => {
  const { owner, integration, agentId } = await withAgent(orgId);

  await messaging('page', 'page-1', [said('psid-1', 'page-1', 'm_hi', { text: 'Hi' })]);

  const id = await conversationWith(orgId, 'psid-1');

  await owner.conversations.messages.create({ conversationId: id, content: 'I can help.' });
  await runQueued();

  return { owner, integration, agentId, id };
};

describe('the agent answers again', () => {
  it('answers at once, when a member hands the conversation back, what the customer wrote meanwhile', async () => {
    fakeProviders(graphApi);
    const { owner, agentId } = await withAgent('org-fb-agent-back');

    await messaging('page', 'page-1', [said('psid-1', 'page-1', 'm_hi', { text: 'Hi' })]);

    const id = await conversationWith('org-fb-agent-back', 'psid-1');
    // A member answers, which stops the agent; the customer writes twice more.
    await owner.conversations.messages.create({ conversationId: id, content: 'I can help.' });
    await runQueued();
    await messaging('page', 'page-1', [
      said('psid-1', 'page-1', 'm_where', { text: 'Where is my order?' }),
      said('psid-1', 'page-1', 'm_size', { text: 'Size M' }),
    ]);
    expect(agentGot(id)).toHaveLength(1);

    await owner.conversations.setOperator({ ids: [id], operator: 'bot' });

    const { messages } = await owner.conversations.messages.list({ conversationId: id });
    const last = messages.find((message) => message.externalId === 'm_size');

    // Both messages since the member's answer, in one, under a request id of their own.
    expect(agentGot(id).at(-1)).toEqual({
      key: 'customer',
      instance: agentId,
      conversation: id,
      text: 'Where is my order?\nSize M',
      requestId: `resume:${last?.id}`,
    });

    // Already the bot's: nothing goes again.
    await owner.conversations.setOperator({ ids: [id], operator: 'bot' });
    expect(agentGot(id)).toHaveLength(2);
  });

  it('once the conversation is resolved, from the customer’s next message', async () => {
    fakeProviders(graphApi);
    const { owner, id } = await answeredByMember('org-fb-agent-resolved');

    await owner.conversations.setStatus({ ids: [id], status: 'resolved' });
    expect(await owner.conversations.get({ id })).toMatchObject({ operator: 'bot' });

    await messaging('page', 'page-1', [
      said('psid-1', 'page-1', 'm_new', { text: 'One more thing' }),
    ]);
    expect(agentGot(id).at(-1)).toMatchObject({ text: 'One more thing' });
  });

  it('without telling the customer again that a person will answer, when that never reached them', async () => {
    fakeProviders((call) =>
      JSON.stringify(call.body).includes('A person from the team')
        ? Response.json({ error: { message: 'Invalid parameter' } }, { status: 400 })
        : graphApi(call),
    );
    const { owner } = await withAgent('org-fb-agent-unsent');

    await messaging('page', 'page-1', [said('psid-1', 'page-1', 'm_hi', { text: 'Hi' })]);

    const id = await conversationWith('org-fb-agent-unsent', 'psid-1');

    const handOffs = async () =>
      (await owner.conversations.messages.list({ conversationId: id })).messages.filter(
        ({ content }) => content === 'A person from the team will answer you here.',
      );

    await owner.conversations.setOperator({ ids: [id], operator: 'person' });
    await owner.conversations.setOperator({ ids: [id], operator: 'bot' });
    await expect(runQueued(SEND_ATTEMPTS)).rejects.toThrow('Invalid parameter');

    expect(await owner.conversations.get({ id })).toMatchObject({ operator: 'person' });
    expect(await handOffs()).toHaveLength(1);

    await messaging('page', 'page-1', [said('psid-1', 'page-1', 'm_more', { text: 'Hello?' })]);
    await owner.conversations.setOperator({ ids: [id], operator: 'bot' });
    await owner.conversations.setOperator({ ids: [id], operator: 'person' });
    expect(await handOffs()).toHaveLength(2);
  });

  it('once the customer waited on a person as long as the integration says', async () => {
    fakeProviders(graphApi);
    const { owner, integration, agentId, id } = await answeredByMember('org-fb-agent-late');

    expect(await owner.integrations.setAgent({ id: integration.id, takeBackMinutes: 60 })).toEqual({
      id: integration.id,
      agentId,
      takeBackMinutes: 60,
    });

    await messaging('page', 'page-1', [said('psid-1', 'page-1', 'm_late', { text: 'Hello?' })]);

    // Not yet an hour.
    await takeBackWaiting('org-fb-agent-late');
    expect(await owner.conversations.get({ id })).toMatchObject({ operator: 'person' });

    await withOrg('org-fb-agent-late', (tx) =>
      tx.execute(sql`update frontline_conversations
        set waiting_since = now() - interval '61 minutes' where id = ${id}`),
    );
    await takeBackWaiting('org-fb-agent-late');

    expect(await owner.conversations.get({ id })).toMatchObject({ operator: 'bot' });

    const { messages } = await owner.conversations.messages.list({ conversationId: id });
    const late = messages.find((message) => message.externalId === 'm_late');

    expect(agentGot(id).at(-1)).toMatchObject({ text: 'Hello?', requestId: `resume:${late?.id}` });
  });
});
