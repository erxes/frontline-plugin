import { createRouterClient } from '@orpc/server';
import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { JOB_RUNS } from '#/jobs.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { router } from '#/router.ts';
import { answeredBy } from '#/test/agents.ts';
import { clientAs, memberOf } from '#/test/member.ts';
import { core } from './standIns.ts';
import {
  agentAsks,
  agentEvent,
  agentFinished as finished,
  agents,
  messenger,
  send,
  setUp,
  write,
} from './visitors.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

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

const agentOf = (orgId: string) => agents.get(orgId) ?? '';

const approverIn = (orgId: string) =>
  clientAs(orgId, [PERMISSIONS.inboxView, PERMISSIONS.agentApprove], 'teammate');

describe('an agent whose owner limits what it may do', () => {
  it('shows its request to the channel, and takes one yes from a member who may approve', async () => {
    const orgId = 'org-rules-b';
    const { owner, teammate, token } = await withAgent(orgId, 'autopilot');
    const id = await write(token, 'My money back?');
    const approver = approverIn(orgId);

    expect((await agentAsks(orgId, id, 'ask-b')).status).toBe(204);
    expect(core.notified.at(-1)).toMatchObject({
      kind: 'frontline.agent.approval_requested',
      userIds: ['teammate', `user-${orgId}`],
    });

    const { approvals, lastMessage } = await teammate.conversations.agentApprovals({ id });

    expect(approvals).toMatchObject([{ id: 'ask-b', amount: 7000, status: 'waiting' }]);
    expect(lastMessage?.content).toBe('My money back?');

    const yes = {
      id,
      approvalId: 'ask-b',
      decision: 'approve',
      lastMessageId: lastMessage?.id ?? null,
    } as const;

    await expect(teammate.conversations.decideAgentApproval(yes)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    const support = createRouterClient(router, {
      context: { member: { ...memberOf(orgId, undefined, 'visitor', 'owner'), support: true } },
    });

    await expect(support.conversations.decideAgentApproval(yes)).rejects.toMatchObject({
      message: "erxes support can't write to customers",
    });
    await expect(
      clientAs('org-rules-other').conversations.decideAgentApproval(yes),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const elsewhere = await write(token, 'Another thing');

    await expect(
      owner.conversations.decideAgentApproval({ ...yes, id: elsewhere, lastMessageId: null }),
    ).rejects.toThrow('wrote again');

    // A yes that missed the customer's last words is refused.
    await send(token, 'Never mind', id);
    await expect(approver.conversations.decideAgentApproval(yes)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(core.decided.filter((each) => each.id === 'ask-b')).toEqual([]);

    const now = await approver.conversations.agentApprovals({ id });
    const seen = { ...yes, lastMessageId: now.lastMessage?.id ?? null };

    const both = await Promise.all([
      approver.conversations.decideAgentApproval(seen),
      approver.conversations.decideAgentApproval(seen),
    ]);

    expect(both.map(({ status }) => status)).toEqual(['done', 'done']);
    expect(both.filter(({ decided }) => decided)).toHaveLength(1);
    expect(core.decided.filter((each) => each.id === 'ask-b')).toEqual([
      { id: 'ask-b', decision: 'approve', userId: 'teammate', resume: true },
    ]);
    expect((await teammate.conversations.get({ id })).operator).toBe('bot');
  });

  it('leaves the customer to a person when it is outside its hours or nobody answered in time', async () => {
    const orgId = 'org-rules-c';
    const { owner, teammate, token, id: integrationId } = await withAgent(orgId, 'autopilot');
    const late = await write(token, 'My money back?');
    const ignored = await write(token, 'And the other one?');

    await agentAsks(orgId, late, 'ask-late');
    await agentAsks(orgId, ignored, 'ask-ignored');

    const job = {
      orgId,
      name: 'inbox.agent-approval-expired',
      jobId: 'job-1',
      attempt: 1,
      payload: {
        conversationId: ignored,
        agentId: agentOf(orgId),
        approvalId: 'ask-ignored',
        summary: 'Refund an order',
      },
    };

    expect(core.jobs.at(-1)).toMatchObject({ name: job.name, payload: job.payload });

    // Answered or still waiting: the job leaves it alone.
    await JOB_RUNS[job.name]?.(job);
    expect((await teammate.conversations.get({ id: ignored })).operator).toBe('bot');

    for (const each of core.approvals) if (each.id === 'ask-ignored') each.status = 'expired';

    await JOB_RUNS[job.name]?.(job);
    await JOB_RUNS[job.name]?.(job);
    expect((await teammate.conversations.get({ id: ignored })).operator).toBe('person');

    const { messages } = await teammate.conversations.messages.list({ conversationId: ignored });

    expect(messages.filter(({ internal }) => internal)).toMatchObject([
      { content: 'Nobody answered the agent in time, so it did nothing: Refund an order' },
    ]);

    await owner.integrations.setAgent({
      id: integrationId,
      schedule: { ...allDay, mode: 'after_hours' },
    });

    const no = { id: late, approvalId: 'ask-late', lastMessageId: null };
    const approver = approverIn(orgId).conversations;

    expect(await approver.decideAgentApproval({ ...no, decision: 'decline' })).toMatchObject({
      status: 'declined',
      decided: true,
    });
    expect(core.decided.at(-1)).toMatchObject({ resume: false });
    expect((await teammate.conversations.get({ id: late })).operator).toBe('person');
  });
});
