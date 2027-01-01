import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { answeredBy } from '#/test/agents.ts';
import { clientAs } from '#/test/member.ts';
import { core } from './standIns.ts';
import { connect, coreEvent, messenger, Sent, send, setUp, write } from './visitors.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

/** The agent of each organisation's messenger. */
const agents = new Map<string, string>();

/** Core delivers its event `type` about the organisation's agent in conversation `id`. */
const agentEvent = (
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
const agentFinished = (
  orgId: string,
  eventId: string,
  key: string,
  answer: string,
  blocks: Record<string, unknown>[] = [],
) => agentEvent(orgId, eventId, 'core.plugin_agent.finished', key, { answer, blocks });

const Page = z.object({
  items: z.array(
    z.object({
      content: z.string(),
      fromAgent: z.boolean(),
      fromVisitor: z.boolean(),
      blocks: z.array(z.record(z.string(), z.unknown())),
    }),
  ),
});

/** A product card and a payment link, as core sends them. */
const blocks = [
  {
    kind: 'product',
    title: 'Felt boots',
    price: '450,000₮',
    text: 'Handmade in Arkhangai.',
    imageUrl: 'https://shop.example.com/boots.jpg',
    url: 'https://shop.example.com/boots',
  },
  { kind: 'payment', title: 'Pay', url: 'https://pay.example.com/i/1', amount: '450,000₮' },
];

/** The conversation's messages as its visitor reads them, oldest first. */
const visitorReads = async (token: string, id: string) =>
  Page.parse((await messenger.get(`/conversations/${id}/messages`, token)).body).items.toReversed();

/** The HTML the visitor's messenger draws of each message, oldest first. */
const visitorHtml = async (token: string, id: string) =>
  z
    .object({ items: z.array(z.object({ html: z.string().nullable() })) })
    .parse((await messenger.get(`/conversations/${id}/messages`, token)).body)
    .items.map(({ html }) => html)
    .toReversed();

/** The identity set-up, with its messenger answered by an agent. */
const withAgent = async (orgId: string) => {
  const set = await setUp(orgId);

  agents.set(orgId, await answeredBy(set.owner, set.id));

  return set;
};

describe("a messenger's agent", () => {
  it('lets channel admins confirm current sources without seeing instructions', async () => {
    const orgId = 'org-review-agent';
    const { owner, teammate, id } = await setUp(orgId);
    const admin = clientAs(orgId, [PERMISSIONS.channelView]);
    const agent = await owner.agents.create({ name: 'Helper', instructions: 'Private' });
    const topic = await owner.knowledgebase.topics.create({ title: 'Help' });
    const pick = { id, agentId: agent.id };
    await expect(teammate.integrations.reviewAgent(pick)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(clientAs('other').integrations.reviewAgent(pick)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(admin.integrations.setAgent(pick)).rejects.toMatchObject({ code: 'CONFLICT' });
    const before = await admin.integrations.reviewAgent(pick);
    await owner.agents.attach({ id: agent.id, topicId: topic.id });
    await expect(
      admin.integrations.setAgent({ ...pick, reviewed: before.reviewed }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const attached = await admin.integrations.reviewAgent(pick);
    await owner.agents.update({ id: agent.id, web: true });
    await expect(
      admin.integrations.setAgent({ ...pick, reviewed: attached.reviewed }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await owner.integrations.get({ id })).agentId).toBeNull();
    const { reviewed, ...review } = await admin.integrations.reviewAgent(pick);
    expect(review).toEqual({ name: 'Helper', sources: ['Help'], web: true });
    await expect(admin.integrations.setAgent({ ...pick, reviewed })).resolves.toMatchObject(pick);
  });

  it('gets each visitor message, by its conversation', async () => {
    const { owner, id, key, signed, hers, token } = await withAgent('org-id-agent-a');
    const stranger = await send(token, 'Do you ship to Darkhan?');
    const annToken = (await connect({ key, identity: signed() })).token;
    const fromAnn = await send(annToken, 'Where is my order?', hers);

    const chat = { key: 'customer', instance: agents.get('org-id-agent-a') };

    expect(core.submitted).toContainEqual({
      ...chat,
      conversation: stranger.conversationId,
      text: 'Do you ship to Darkhan?',
      requestId: stranger.id,
    });
    expect(core.submitted).toContainEqual({
      ...chat,
      conversation: hers,
      text: 'Where is my order?',
      requestId: fromAnn.id,
    });

    await owner.integrations.setAgent({ id, agentId: null });
    await send(token, 'Anyone there?', stranger.conversationId);

    expect(core.submitted.map(({ text }) => text)).not.toContain('Anyone there?');
  });

  it('posts its answer to the visitor as the bot, once, with what it showed', async () => {
    const { teammate, token } = await withAgent('org-id-agent-b');
    const id = await write(token, 'Do you ship daily?');
    expect(await teammate.conversations.counts({})).toMatchObject({
      unread: 2,
      awaitingResponse: 2,
    });
    // A newer core may show a kind this build can't draw; it is left out.
    const shown = [...blocks, { kind: 'booking', bookingId: 'b-1' }];

    // Core's agents answer in markdown.
    const answer = 'We **do**, see [rates](https://shop.example.com/rates).';

    expect((await agentFinished('org-id-agent-b', 'ev-b', id, answer, shown)).status).toBe(204);
    // Core may deliver an event again.
    await agentFinished('org-id-agent-b', 'ev-b', id, answer, shown);

    // The visitor and the team read it formatted, its link opening in a new tab.
    const html =
      '<p>We <strong>do</strong>, see <a href="https://shop.example.com/rates" target="_blank" rel="noreferrer">rates</a>.</p>';

    expect(await visitorReads(token, id)).toEqual([
      { content: 'Do you ship daily?', fromAgent: false, fromVisitor: true, blocks: [] },
      { content: answer, fromAgent: true, fromVisitor: false, blocks },
    ]);
    expect(await visitorHtml(token, id)).toEqual([null, html]);
    expect(
      (await teammate.conversations.messages.list({ conversationId: id })).messages.map(
        (message) => message.blocks,
      ),
    ).toEqual([blocks, []]);
    expect(
      (await teammate.conversations.messages.list({ conversationId: id })).messages[0],
    ).toMatchObject({ fromAgent: true, html });
    // The list's preview reads it as plain text.
    expect(await teammate.conversations.get({ id })).toMatchObject({
      operator: 'bot',
      content: 'We do, see rates: https://shop.example.com/rates.',
      customerRespondedLast: false,
    });
    expect(await teammate.conversations.counts({})).toMatchObject({
      unread: 2,
      awaitingResponse: 1,
      overdue: 0,
    });
  });

  it('hands the conversation to a person when core refuses the message, telling the customer', async () => {
    const { teammate, token } = await withAgent('org-id-agent-d');
    const id = await write(token, core.refused);
    const line = 'A person from our team will reply to you here.';

    await expect
      .poll(async () => (await teammate.conversations.get({ id })).operator)
      .toBe('person');
    expect((await visitorReads(token, id)).map(({ content }) => content)).toEqual([
      core.refused,
      line,
    ]);
    expect(
      (await teammate.conversations.messages.list({ conversationId: id })).messages
        .filter(({ internal }) => internal)
        .map(({ content }) => content),
    ).toEqual([
      'The agent gave no answer, so a person needs to reply: The AI service could not be reached.',
    ]);
  });

  it('hands the conversation to a person once, with a note to the team why, when it hands off', async () => {
    const { teammate, token } = await withAgent('org-id-agent-e');
    const id = await write(token, 'I want my money back');
    const why = 'The customer asks for a refund';

    // Core sends the agent's line to the customer as its answer, then the hand-off.
    await agentFinished('org-id-agent-e', 'ev-e1', id, 'A person will answer you shortly.');

    const handedOff = () =>
      agentEvent('org-id-agent-e', 'ev-e2', 'core.plugin_agent.handed_off', id, { reason: why });

    expect((await handedOff()).status).toBe(204);
    // Core may deliver an event again.
    await handedOff();

    expect(await teammate.conversations.get({ id })).toMatchObject({ operator: 'person' });
    expect(
      (await teammate.conversations.messages.list({ conversationId: id })).messages.map(
        ({ content, internal }) => ({ content, internal }),
      ),
    ).toEqual([
      { content: `The agent handed this conversation to a person: ${why}`, internal: true },
      { content: 'A person will answer you shortly.', internal: false },
      { content: 'I want my money back', internal: false },
    ]);
    // The customer reads the agent's line, and no second hand-off message.
    expect((await visitorReads(token, id)).map(({ content }) => content)).toEqual([
      'I want my money back',
      'A person will answer you shortly.',
    ]);

    await send(token, 'Hello?', id);
    expect(core.submitted.map(({ text }) => text)).not.toContain('Hello?');
  });

  it('tells the customer of a hand-off core delivers before the answer, unless a member took it', async () => {
    const orgId = 'org-id-agent-g';
    const { owner, teammate, token } = await withAgent(orgId);
    const line = 'A person will reply soon.';

    /** Core delivers a hand-off of a new conversation, then, after `between`, its answer. */
    const handedOffFirst = async (between?: (id: string) => Promise<unknown>) => {
      const id = await write(token, 'I want to talk to a person');
      const type = 'core.plugin_agent.handed_off';

      await agentEvent(orgId, `${id}-off`, type, id, { reason: 'They ask for a person' });
      await between?.(id);
      await agentFinished(orgId, `${id}-said`, id, line);
      // Core may deliver an event again.
      await agentFinished(orgId, `${id}-said`, id, line);

      expect((await teammate.conversations.get({ id })).operator).toBe('person');

      return (await visitorReads(token, id)).map(({ content }) => content);
    };

    expect(await handedOffFirst()).toEqual(['I want to talk to a person', line]);
    expect(
      await handedOffFirst((id) =>
        teammate.conversations.messages.create({ conversationId: id, content: 'Hi, Bat here.' }),
      ),
    ).toEqual(['I want to talk to a person', 'Hi, Bat here.']);
    expect(
      await handedOffFirst((id) =>
        owner.conversations.assign({ ids: [id], assigneeId: 'teammate' }),
      ),
    ).toEqual(['I want to talk to a person']);
  });

  it("shows a member the agent's runs in a conversation, and restarts it", async () => {
    const { owner, teammate, id: integrationId, hers, token } = await withAgent('org-id-agent-f');
    const id = await write(token, 'Do you ship?');

    await send(token, 'To Darkhan?', id);

    const { agentId, runs } = await teammate.conversations.agentRuns({ id });

    const instance = agents.get('org-id-agent-f');

    expect(agentId).toBe(instance);
    expect(runs.map(({ text }) => text)).toEqual(['To Darkhan?', 'Do you ship?']);
    expect(runs[0]?.calls).toEqual([
      expect.objectContaining({ procedure: 'orders.list', ok: false, status: 403 }),
    ]);
    expect(await teammate.conversations.restartAgent({ id })).toEqual({ ok: true });
    expect(core.restarted).toContainEqual({ key: 'customer', instance, conversation: id });

    // Ann wrote before the messenger had its agent, so it never ran there.
    expect((await teammate.conversations.agentRuns({ id: hers })).runs).toEqual([]);

    // Without an agent on the messenger, there is none to ask.
    await owner.integrations.setAgent({ id: integrationId, agentId: null });
    await expect(teammate.conversations.agentRuns({ id })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('stops answering once a member replies', async () => {
    const { teammate, token } = await withAgent('org-id-agent-c');
    const id = await write(token, 'Hello?');

    await teammate.conversations.messages.create({ conversationId: id, content: 'I can help.' });

    expect(await teammate.conversations.get({ id })).toMatchObject({ operator: 'person' });

    await write(token, 'Thanks!', id);
    await agentFinished('org-id-agent-c', 'ev-c', id, 'Late answer');

    expect(core.submitted.map(({ text }) => text)).not.toContain('Thanks!');
    expect((await visitorReads(token, id)).map(({ content }) => content)).toEqual([
      'Hello?',
      'I can help.',
      'Thanks!',
    ]);
  });
});

const faq = [{ id: 'ship', question: 'Do you ship to Darkhan?', answer: 'Yes, in two days.' }];

/** The agent set-up, with the messenger's one common question. */
const withFaq = async (orgId: string) => {
  const set = await withAgent(orgId);

  await set.owner.integrations.update({ id: set.id, config: { faq } });

  return set;
};

/** What the agent was given in conversation `id`. */
const agentGot = (id: string) => core.submitted.filter((each) => each.conversation === id);

describe("a messenger's common questions", () => {
  it('answers a tapped one as the bot at once, in the open conversation, without the agent', async () => {
    const { teammate, token } = await withFaq('org-id-faq-a');
    const tapped = Sent.parse((await messenger.post('/faq/ship', {}, token)).body);
    const id = tapped.conversationId;

    expect(await visitorReads(token, id)).toEqual([
      { content: 'Do you ship to Darkhan?', fromAgent: false, fromVisitor: true, blocks: [] },
      { content: 'Yes, in two days.', fromAgent: false, fromVisitor: false, blocks: [] },
    ]);
    expect(await teammate.conversations.get({ id })).toMatchObject({
      operator: 'bot',
      content: 'Yes, in two days.',
    });
    expect(agentGot(id)).toEqual([]);

    // A second tap continues that conversation; an entry the messenger lacks is refused.
    expect(Sent.parse((await messenger.post('/faq/ship', {}, token)).body).conversationId).toBe(id);
    expect((await messenger.post('/faq/nope', {}, token)).status).toBe(404);

    // A typed message goes to the agent as before.
    await send(token, 'And to Erdenet?', id);
    expect(agentGot(id).map(({ text }) => text)).toEqual(['And to Erdenet?']);
  });

  it('answers a typed message that asks one exactly, and nothing near it', async () => {
    const { token } = await withFaq('org-id-faq-b');
    const id = await write(token, '  do you SHIP to darkhan ?! ');

    await send(token, 'Do you ship to Darkhan today?', id);

    expect(await visitorReads(token, id)).toEqual([
      { content: 'do you SHIP to darkhan ?!', fromAgent: false, fromVisitor: true, blocks: [] },
      { content: 'Yes, in two days.', fromAgent: false, fromVisitor: false, blocks: [] },
      { content: 'Do you ship to Darkhan today?', fromAgent: false, fromVisitor: true, blocks: [] },
    ]);
    expect(agentGot(id).map(({ text }) => text)).toEqual(['Do you ship to Darkhan today?']);
  });
});
