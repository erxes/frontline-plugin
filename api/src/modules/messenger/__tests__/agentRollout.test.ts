import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { answeredBy } from '#/test/agents.ts';
import { clientAs } from '#/test/member.ts';
import { core } from './standIns.ts';
import { coreEvent, messenger, send, setUp, write } from './visitors.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

/** The agent of each organisation's messenger. */
const agents = new Map<string, string>();

/** Core delivers its event `type` about the organisation's agent in conversation `key`. */
const agentEvent = (
  orgId: string,
  id: string,
  type: string,
  key: string,
  rest: Record<string, unknown>,
) => {
  const payload = {
    plugin: 'frontline',
    key: 'customer',
    instance: agents.get(orgId),
    conversation: key,
    ...rest,
  };

  return coreEvent(orgId, type, payload, { id });
};

const finished = (orgId: string, id: string, key: string, answer: string, blocks: unknown[] = []) =>
  agentEvent(orgId, id, 'core.plugin_agent.finished', key, { answer, blocks });

const handedOff = (orgId: string, id: string, key: string, reason: string) =>
  agentEvent(orgId, id, 'core.plugin_agent.handed_off', key, { reason });

const product = {
  kind: 'product',
  title: 'Felt boots',
  price: '450,000₮',
  text: 'Handmade in Arkhangai.',
  imageUrl: 'https://shop.example.com/boots.jpg',
  url: 'https://shop.example.com/boots',
};

const Page = z.object({
  items: z.array(z.object({ content: z.string(), blocks: z.array(z.unknown()) })),
});

/** What the visitor reads of conversation `id`, oldest first. */
const visitorReads = async (token: string, id: string) =>
  Page.parse((await messenger.get(`/conversations/${id}/messages`, token)).body)
    .items.map(({ content }) => content)
    .toReversed();

/** The messenger set-up, answered by an agent in `mode`. */
const withAgent = async (orgId: string, mode: 'autopilot' | 'shadow') => {
  const set = await setUp(orgId);

  agents.set(orgId, await answeredBy(set.owner, set.id));
  await set.owner.integrations.setAgent({ id: set.id, mode });

  return set;
};

/** What core's agent was given in conversation `id`. */
const agentGot = (id: string) =>
  core.submitted.filter((each) => each.conversation === id).map(({ text }) => text);

describe('an agent in shadow mode', () => {
  it('drafts its answer for members and never sends it to the customer', async () => {
    const orgId = 'org-shadow-a';
    const { teammate, token } = await withAgent(orgId, 'shadow');
    const id = await write(token, 'Do you have felt boots?');

    expect(agentGot(id)).toEqual(['Do you have felt boots?']);
    expect((await finished(orgId, 'ev-a1', id, 'Yes, 450,000₮.', [product])).status).toBe(204);
    // Core may deliver an event again.
    await finished(orgId, 'ev-a1', id, 'Yes, 450,000₮.', [product]);

    expect(await visitorReads(token, id)).toEqual(['Do you have felt boots?']);
    expect(await teammate.conversations.get({ id })).toMatchObject({
      customerRespondedLast: true,
      messageCount: 1,
      agentMode: 'shadow',
    });
    expect(await teammate.conversations.agentDraft({ id })).toMatchObject({
      conversationId: id,
      agentId: agents.get(orgId),
      content: 'Yes, 450,000₮.',
      blocks: [product],
      handedOffReason: null,
    });

    // A hand-off notes why on the draft; people answer already, so nobody takes it.
    await handedOff(orgId, 'ev-a2', id, 'The customer asks for a discount');
    expect(await teammate.conversations.agentDraft({ id })).toMatchObject({
      content: 'Yes, 450,000₮.',
      handedOffReason: 'The customer asks for a discount',
    });
    expect(await teammate.conversations.messages.list({ conversationId: id })).toMatchObject({
      messages: [{ content: 'Do you have felt boots?' }],
    });
  });

  it('tells only the team when its run fails', async () => {
    const orgId = 'org-shadow-e';
    const { teammate, token } = await withAgent(orgId, 'shadow');
    const id = await write(token, 'Do you ship?');
    const reason = 'The AI provider failed to answer.';

    await agentEvent(orgId, 'ev-e1', 'core.plugin_agent.failed', id, { reason });

    expect(await visitorReads(token, id)).toEqual(['Do you ship?']);
    expect((await teammate.conversations.messages.list({ conversationId: id })).messages).toEqual([
      expect.objectContaining({
        internal: true,
        content: `The agent gave no answer, so a person needs to reply: ${reason}`,
      }),
      expect.objectContaining({ content: 'Do you ship?' }),
    ]);
  });

  it("clears the draft once a member replies, and drafts the customer's next message", async () => {
    const orgId = 'org-shadow-b';
    const { teammate, token } = await withAgent(orgId, 'shadow');
    const id = await write(token, 'Where is my order?');

    await finished(orgId, 'ev-b1', id, 'It ships today.');
    await teammate.conversations.messages.create({
      conversationId: id,
      content: 'It ships today, with tracking.',
    });

    expect(await teammate.conversations.agentDraft({ id })).toBeNull();
    expect(await visitorReads(token, id)).toEqual([
      'Where is my order?',
      'It ships today, with tracking.',
    ]);

    // The agent keeps drafting after a member took the conversation.
    await send(token, 'Thanks! And returns?', id);
    expect(agentGot(id)).toEqual(['Where is my order?', 'Thanks! And returns?']);
    await finished(orgId, 'ev-b2', id, 'Returns take 14 days.');

    // A note stays with the team, so the draft stays too.
    await teammate.conversations.messages.create({
      conversationId: id,
      content: 'Checking the policy',
      internal: true,
    });
    expect(await teammate.conversations.agentDraft({ id })).toMatchObject({
      content: 'Returns take 14 days.',
    });
  });

  it('lets a member dismiss the draft, or send it as the agent with what it showed', async () => {
    const orgId = 'org-shadow-c';
    const { teammate, token } = await withAgent(orgId, 'shadow');
    const id = await write(token, 'Boots?');

    await finished(orgId, 'ev-c1', id, 'Not this one.');
    expect(await teammate.conversations.dismissAgentDraft({ id })).toEqual({ dismissed: true });
    expect(await teammate.conversations.agentDraft({ id })).toBeNull();
    expect(await teammate.conversations.dismissAgentDraft({ id })).toEqual({ dismissed: false });
    await expect(teammate.conversations.sendAgentDraft({ id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    await finished(orgId, 'ev-c2', id, 'These ones:', [product]);
    expect(await teammate.conversations.sendAgentDraft({ id })).toEqual({ sent: true });

    expect(
      Page.parse((await messenger.get(`/conversations/${id}/messages`, token)).body).items[0],
    ).toEqual({ content: 'These ones:', blocks: [product] });
    expect(await teammate.conversations.agentDraft({ id })).toBeNull();
    expect(await teammate.conversations.get({ id })).toMatchObject({
      customerRespondedLast: false,
    });
  });

  it("shows another organisation's member nothing", async () => {
    const orgId = 'org-shadow-d';
    const { token } = await withAgent(orgId, 'shadow');
    const id = await write(token, 'Hello');
    const stranger = clientAs('org-shadow-other');

    await finished(orgId, 'ev-d1', id, 'Hi!');

    await expect(stranger.conversations.agentDraft({ id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(stranger.conversations.dismissAgentDraft({ id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(stranger.conversations.sendAgentDraft({ id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('an agent on autopilot whose run fails', () => {
  it('tells the customer once, in the messenger’s language, and the team why', async () => {
    const orgId = 'org-autopilot-fails';
    const { owner, teammate, token, id: integrationId } = await withAgent(orgId, 'autopilot');

    await owner.integrations.update({ id: integrationId, config: { language: 'mn' } });

    const id = await write(token, 'Өрөө бий юу?');
    const reason = 'The AI provider rejected the API key: update it in Settings › Integrations.';

    const failed = (event: string) =>
      agentEvent(orgId, event, 'core.plugin_agent.failed', id, { reason });

    expect((await failed('ev-f1')).status).toBe(204);
    // Core may deliver an event again, and an answer may still come late.
    await failed('ev-f1');
    await finished(orgId, 'ev-f2', id, 'Late answer');

    const told = ['Өрөө бий юу?', 'Манай ажилтан танд энд хариулна.'];

    expect(await visitorReads(token, id)).toEqual(told);
    // The customer still waits for the person.
    expect(await teammate.conversations.get({ id })).toMatchObject({
      operator: 'person',
      customerRespondedLast: true,
    });

    // The agent has it again, gets the same message and fails: nobody is told twice.
    await teammate.conversations.setOperator({ ids: [id], operator: 'bot' });
    expect(agentGot(id)).toEqual(['Өрөө бий юу?', 'Өрөө бий юу?']);
    await failed('ev-f3');

    expect((await teammate.conversations.get({ id })).operator).toBe('person');
    expect(await visitorReads(token, id)).toEqual(told);
    expect(
      (await teammate.conversations.messages.list({ conversationId: id })).messages
        .filter(({ internal }) => internal)
        .map(({ content }) => content),
    ).toEqual([`The agent gave no answer, so a person needs to reply: ${reason}`]);
  });
});

/** Business hours of every hour of every day, in UTC. */
const allDay = { timeZone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 };

describe("an agent's schedule", () => {
  it('leaves the conversation to people outside its hours, and answers within them', async () => {
    const orgId = 'org-schedule-a';
    const { owner, teammate, token, id: integrationId } = await withAgent(orgId, 'autopilot');

    // After hours only, while business hours never end: people answer.
    const saved = await owner.integrations.setAgent({
      id: integrationId,
      schedule: { ...allDay, mode: 'after_hours' },
    });

    expect(saved).toMatchObject({
      agentMode: 'autopilot',
      agentSchedule: { ...allDay, mode: 'after_hours' },
    });

    const human = await write(token, 'Anyone there?');

    expect(agentGot(human)).toEqual([]);
    await expect
      .poll(async () => (await teammate.conversations.get({ id: human })).operator)
      .toBe('person');

    // Within business hours, always: the agent answers.
    await owner.integrations.setAgent({
      id: integrationId,
      schedule: { ...allDay, mode: 'business_hours' },
    });

    const answered = await write(token, 'Do you ship?');

    expect(agentGot(answered)).toEqual(['Do you ship?']);
    expect((await teammate.conversations.get({ id: answered })).operator).toBe('bot');

    // Null drops the schedule.
    expect(await owner.integrations.setAgent({ id: integrationId, schedule: null })).toMatchObject({
      agentSchedule: null,
    });
  });

  it('refuses a schedule that ends before it starts, or an unknown time zone', async () => {
    const { owner, id } = await setUp('org-schedule-b');

    await expect(
      owner.integrations.setAgent({
        id,
        schedule: { ...allDay, startHour: 18, endHour: 9, mode: 'after_hours' },
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      owner.integrations.setAgent({
        id,
        schedule: { ...allDay, timeZone: 'Mars/Olympus', mode: 'after_hours' },
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(await owner.integrations.get({ id })).toMatchObject({
      agentMode: 'autopilot',
      agentSchedule: null,
    });
  });
});
