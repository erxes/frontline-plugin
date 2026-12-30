import { type Column, inArray, sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { agentSessions } from '#/db/agentSessions.ts';
import { withOrg } from '#/db/client.ts';
import { conversations } from '#/db/inbox.ts';
import { PERMISSIONS } from '#/permissions.ts';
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

    // A person sent it, so the agent did not finish the conversation by itself.
    await teammate.conversations.setStatus({ ids: [id], status: 'resolved' });
    expect(await teammate.reports.agents(thisWeek())).toMatchObject({ finished: 0, person: 1 });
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

/** An hour each way of now, which every conversation of a test starts in. */
const thisWeek = () => ({
  from: new Date(Date.now() - 3_600_000),
  to: new Date(Date.now() + 3_600_000),
  timeZone: 'Asia/Ulaanbaatar',
});

const dayBefore = (column: Column) => sql`${column} - interval '25 hours'`;

/** As if a day passed in the conversations, but for when each began. */
const passDay = (orgId: string, ids: string[]) =>
  withOrg(orgId, async (tx) => {
    await tx
      .update(agentSessions)
      .set({ lastAnsweredAt: dayBefore(agentSessions.lastAnsweredAt) })
      .where(inArray(agentSessions.conversationId, ids));
    await tx
      .update(conversations)
      .set({ waitingSince: dayBefore(conversations.waitingSince) })
      .where(inArray(conversations.id, ids));
  });

describe('the report of what agents did', () => {
  it('counts a conversation as finished only once it is over with no person in it', async () => {
    const orgId = 'org-outcomes-a';
    const { teammate, token } = await withAgent(orgId, 'autopilot');
    const agentId = agents.get(orgId);

    const answered = async (text: string) => {
      const id = await write(token, text);

      await finished(orgId, `ev-${text}`, id, 'Yes.');

      return id;
    };

    const report = () => teammate.reports.agents(thisWeek());

    const outcomes = async (id: string) =>
      (await teammate.reports.agentSessions({ ...thisWeek(), agentId })).sessions
        .filter(({ conversationId }) => conversationId === id)
        .map(({ outcome }) => outcome);

    expect(await report()).toMatchObject({ taken: 0, agents: [], countedSince: null });

    const quiet = await answered('quiet');
    const resolved = await answered('resolved');
    const replied = await answered('replied');
    const handed = await answered('handed');
    const waiting = await answered('waiting');

    expect(await report()).toMatchObject({ taken: 5, finished: 0, person: 0, ongoing: 5 });

    await teammate.conversations.setStatus({ ids: [resolved], status: 'resolved' });
    expect(await outcomes(resolved)).toEqual(['finished']);

    // A member who goes on with what they resolved took part in it.
    await teammate.conversations.setStatus({ ids: [replied], status: 'resolved' });
    await teammate.conversations.messages.create({ conversationId: replied, content: 'Also…' });
    expect(await outcomes(replied)).toEqual(['person']);

    // Resolving a handed-off conversation gives it back to the agent, but a person had it.
    await handedOff(orgId, 'ev-handed-off', handed, 'Wants a discount');
    await teammate.conversations.setStatus({ ids: [handed], status: 'resolved' });
    expect(await teammate.conversations.get({ id: handed })).toMatchObject({ operator: 'bot' });

    // A note stays with the team.
    await teammate.conversations.messages.create({
      conversationId: quiet,
      content: 'Nicely done',
      internal: true,
    });
    await send(token, 'Hello?', waiting);

    await passDay(orgId, [quiet, waiting]);
    expect(await outcomes(quiet)).toEqual(['finished']);
    // Its customer wrote and nobody answered.
    expect(await outcomes(waiting)).toEqual(['ongoing']);
    expect(await report()).toMatchObject({ taken: 5, finished: 2, person: 2, ongoing: 1 });

    // Back after a day, the same customer is a conversation of its own, and a person's reply to
    // it leaves the first one as it ended.
    await send(token, 'And returns?', quiet);
    await finished(orgId, 'ev-quiet-2', quiet, '14 days.');
    await teammate.conversations.messages.create({ conversationId: quiet, content: 'Hi!' });
    expect(await outcomes(quiet)).toEqual(['person', 'finished']);

    const { sessions } = await teammate.reports.agentSessions({
      ...thisWeek(),
      outcome: 'finished',
    });

    expect(sessions.map((row) => row.conversationId).toSorted()).toEqual(
      [quiet, resolved].toSorted(),
    );
    expect(sessions[0]).toMatchObject({ agentName: 'Shop assistant', channelName: 'Support' });
    expect((await report()).agents).toEqual([
      { agentId, name: 'Shop assistant', taken: 6, finished: 2, person: 3, ongoing: 1 },
    ]);

    // Only a member of the channel, or one who manages them all, sees them.
    const outsider = clientAs(orgId, [PERMISSIONS.inboxView], 'outsider');

    await expect(outsider.reports.agents(thisWeek())).resolves.toMatchObject({ taken: 0 });
    await expect(outsider.reports.agentSessions(thisWeek())).resolves.toMatchObject({
      sessions: [],
    });
    await expect(clientAs('org-outcomes-other').reports.agents(thisWeek())).resolves.toMatchObject({
      taken: 0,
      countedSince: null,
    });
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
