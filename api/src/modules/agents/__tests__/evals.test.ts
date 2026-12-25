import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { withOrg } from '#/db/client.ts';
import { conversations, integrations, messages } from '#/db/inbox.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';

const DAY = 86_400_000;

type Said = { from: 'customer' | 'member' | 'bot'; text: string; internal?: boolean };

const HI: Said = { from: 'member', text: 'Hi' };

/** An organisation whose owner belongs to a channel with one integration and a customer agent. */
const shop = async () => {
  const orgId = `org-${randomUUID()}`;
  const owner = clientAs(orgId);
  const channel = await owner.channels.create({ name: 'Support' });
  const agent = await owner.agents.create({ name: 'Shop assistant', instructions: 'Be short.' });

  const [integration] = await withOrg(orgId, (tx) =>
    tx
      .insert(integrations)
      .values({ orgId, channelId: channel.id, kind: 'messenger', name: 'Site', createdBy: 'owner' })
      .returning({ id: integrations.id }),
  );

  /** A conversation of `said`, a minute apart, ending `daysAgo` and resolved then unless `open`. */
  const chat = async (said: Said[], { daysAgo = 0.5, open = false } = {}) => {
    const start = Date.now() - daysAgo * DAY - said.length * 60_000;

    return withOrg(orgId, async (tx) => {
      const [conversation] = await tx
        .insert(conversations)
        .values({
          orgId,
          channelId: channel.id,
          integrationId: integration?.id ?? '',
          customerId: 'customer-1',
          status: open ? 'open' : 'resolved',
          lastMessageAt: new Date(start + (said.length - 1) * 60_000),
          resolvedAt: open ? null : new Date(Date.now() - daysAgo * DAY),
        })
        .returning({ id: conversations.id });

      const id = conversation?.id ?? '';

      await tx.insert(messages).values(
        said.map(({ from, text, internal = false }, at) => ({
          orgId,
          conversationId: id,
          content: text,
          internal,
          customerId: from === 'customer' ? 'customer-1' : null,
          userId: from === 'member' ? `user-${orgId}` : null,
          createdAt: new Date(start + at * 60_000),
        })),
      );

      return id;
    });
  };

  return { orgId, owner, agent, chat, channelId: channel.id, integrationId: integration?.id };
};

describe('mining eval cases from past chats', () => {
  it('turns resolved conversations a member answered into scrubbed cases', async () => {
    const { owner, agent, chat, channelId } = await shop();

    const answered = await chat([
      { from: 'customer', text: 'Hi, my number is 9911-2233' },
      {
        from: 'customer',
        text: 'Mail bat@example.mn, card 4111 1111 1111 1111. Ordered 2026-12-01',
      },
      { from: 'member', text: 'Checked it: VIP customer', internal: true },
      { from: 'member', text: 'It ships today.' },
      { from: 'member', text: 'Call +976 88112233 with questions.' },
      { from: 'customer', text: 'Thanks!' },
      { from: 'member', text: 'Anytime' },
    ]);

    const handedOff = await chat(
      [
        { from: 'customer', text: 'I want my money back' },
        { from: 'bot', text: 'Let me find a person for you.' },
        { from: 'member', text: 'Refunds take 3 days.' },
      ],
      { daysAgo: 2 },
    );

    await chat([{ from: 'customer', text: 'Still open' }, HI], { open: true });
    await chat([{ from: 'customer', text: 'Nobody answered' }]);
    await chat([
      { from: 'customer', text: 'Only a note' },
      { from: 'member', text: 'Noted', internal: true },
    ]);
    await chat([{ from: 'customer', text: 'Long ago' }, HI], { daysAgo: 40 });

    const mined = await owner.agents.evals.mine({ agentId: agent.id, channelId });

    expect(mined).toEqual([
      expect.objectContaining({
        sourceConversationId: answered,
        channelId,
        customerMessage:
          'Hi, my number is [PHONE]\nMail [EMAIL], card [ACCOUNT]. Ordered 2026-12-01',
        referenceAnswer: 'It ships today.\nCall [PHONE] with questions.',
        expectedOutcome: 'answer',
        checks: [{ type: 'must_not_handoff' }, { type: 'max_chars', value: 800 }],
      }),
      expect.objectContaining({
        sourceConversationId: handedOff,
        customerMessage: 'I want my money back',
        referenceAnswer: 'Refunds take 3 days.',
        expectedOutcome: 'handoff',
        checks: [{ type: 'must_handoff' }],
      }),
    ]);

    expect(await owner.agents.evals.mine({ days: 1, limit: 5 })).toEqual([
      expect.objectContaining({ sourceConversationId: answered }),
    ]);
  });

  it("skips Meta's system rows, so a customer's name stays out of a case", async () => {
    const { owner, agent, chat } = await shop();

    const asked = await chat([
      { from: 'customer', text: 'Bat-Erdene replied to an ad.' },
      { from: 'customer', text: 'Customer has joined' },
      { from: 'customer', text: 'Bot Message' },
      { from: 'customer', text: 'Is the blue shirt in stock?' },
      { from: 'member', text: 'Yes, in every size.' },
    ]);

    await chat([
      { from: 'customer', text: 'Bat-Erdene replied to an ad.' },
      { from: 'member', text: 'Hello?' },
    ]);

    expect(await owner.agents.evals.mine({ agentId: agent.id })).toEqual([
      expect.objectContaining({
        sourceConversationId: asked,
        title: 'Is the blue shirt in stock?',
        customerMessage: 'Is the blue shirt in stock?',
        referenceAnswer: 'Yes, in every size.',
        expectedOutcome: 'answer',
      }),
    ]);

    await owner.agents.evals.addFromConversation({ agentId: agent.id, conversationId: asked });

    expect(await owner.agents.evals.listCases({ agentId: agent.id })).toEqual([
      expect.objectContaining({ customerMessage: 'Is the blue shirt in stock?' }),
    ]);
  });

  it('mines open conversations a member answered with includeOpen, newest first', async () => {
    const { owner, agent, chat } = await shop();

    const resolved = await chat(
      [
        { from: 'customer', text: 'Do you open on Sunday?' },
        { from: 'member', text: 'Yes, from 10.' },
      ],
      { daysAgo: 2 },
    );

    const open = await chat(
      [
        { from: 'customer', text: 'Is delivery free?' },
        { from: 'member', text: 'Over 50,000₮ it is.' },
      ],
      { daysAgo: 1, open: true },
    );

    await chat([{ from: 'customer', text: 'Anyone there?' }], { open: true });
    await chat([{ from: 'customer', text: 'Old question' }, HI], { daysAgo: 40, open: true });

    expect(await owner.agents.evals.mine({ agentId: agent.id })).toEqual([
      expect.objectContaining({ sourceConversationId: resolved }),
    ]);

    expect(await owner.agents.evals.mine({ agentId: agent.id, includeOpen: true })).toEqual([
      expect.objectContaining({
        sourceConversationId: open,
        customerMessage: 'Is delivery free?',
        referenceAnswer: 'Over 50,000₮ it is.',
        resolvedAt: null,
      }),
      expect.objectContaining({ sourceConversationId: resolved }),
    ]);
  });

  it('imports mined cases once, and leaves them out of the next mine', async () => {
    const { owner, agent, chat } = await shop();

    await chat([
      { from: 'customer', text: 'Open on Sunday?' },
      { from: 'member', text: 'Yes' },
    ]);

    const mined = await owner.agents.evals.mine({ agentId: agent.id });
    const added = await owner.agents.evals.createCases({ agentId: agent.id, cases: mined });

    expect(added).toEqual([
      expect.objectContaining({ title: 'Open on Sunday?', referenceAnswer: 'Yes' }),
    ]);
    expect(await owner.agents.evals.createCases({ agentId: agent.id, cases: mined })).toEqual([]);
    expect(await owner.agents.evals.mine({ agentId: agent.id })).toEqual([]);
    expect(await owner.agents.evals.listCases({ agentId: agent.id })).toHaveLength(1);
  });

  it('saves any conversation the member sees as a case, once', async () => {
    const { orgId, owner, agent, chat } = await shop();
    const other = await shop();

    const open = await chat(
      [{ from: 'customer', text: 'Do you deliver to Darkhan? Call 99112233' }],
      { open: true },
    );

    const saved = await owner.agents.evals.addFromConversation({
      agentId: agent.id,
      conversationId: open,
    });

    expect(await owner.agents.evals.listCases({ agentId: agent.id })).toEqual([
      expect.objectContaining({
        id: saved.id,
        sourceConversationId: open,
        customerMessage: 'Do you deliver to Darkhan? Call [PHONE]',
        referenceAnswer: null,
        expectedOutcome: 'answer',
      }),
    ]);

    await expect(
      owner.agents.evals.addFromConversation({ agentId: agent.id, conversationId: open }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    await expect(
      other.owner.agents.evals.addFromConversation({
        agentId: other.agent.id,
        conversationId: open,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // An admin's rights don't reach into a teammate's personal inbox.
    const teammate = clientAs(orgId, undefined, 'teammate');
    const inbox = await teammate.channels.personal();

    const theirs = await chat([{ from: 'customer', text: 'Between us' }, HI]);

    const own = { channelId: inbox.id, kind: 'messenger', name: 'Mine' };
    const mail = await teammate.integrations.create(own);

    await withOrg(orgId, (tx) =>
      tx
        .update(conversations)
        .set({ channelId: inbox.id, integrationId: mail.id })
        .where(eq(conversations.id, theirs)),
    );

    await expect(
      owner.agents.evals.addFromConversation({ agentId: agent.id, conversationId: theirs }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await owner.agents.evals.mine({ channelId: inbox.id })).toEqual([]);

    // Their own stays out too, until they name it.
    const shared = await chat([{ from: 'customer', text: 'Open on Sunday?' }, HI]);
    const named = [{ sourceConversationId: theirs }];

    expect(await teammate.agents.evals.mine({})).toMatchObject([{ sourceConversationId: shared }]);
    expect(await teammate.agents.evals.mine({ channelId: inbox.id })).toMatchObject(named);
    expect(await teammate.agents.evals.mine({ integrationId: mail.id })).toMatchObject(named);

    const silent = await chat([{ from: 'member', text: 'Hello?' }]);

    await expect(
      owner.agents.evals.addFromConversation({ agentId: agent.id, conversationId: silent }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

describe('eval cases', () => {
  it('are scrubbed however they come', async () => {
    const { owner, agent } = await shop();

    const [written] = await owner.agents.evals.createCases({
      agentId: agent.id,
      cases: [
        {
          title: 'Bat 99.11.22.33',
          customerMessage: 'Call 9911 2233 or bat@example.mn on 01.12.2026, not 12.500.000₮',
          referenceAnswer: 'Pay to MN12 0005 0050 0012 3456',
        },
      ],
    });

    expect(written).toMatchObject({
      title: 'Bat [PHONE]',
      customerMessage: 'Call [PHONE] or [EMAIL] on 01.12.2026, not 12.500.000₮',
      referenceAnswer: 'Pay to [ACCOUNT]',
    });

    expect(
      await owner.agents.evals.updateCase({
        id: written?.id ?? '',
        customerMessage: 'Since 2026-12-01 10:30, +976.9911.2233',
      }),
    ).toMatchObject({ customerMessage: 'Since 2026-12-01 10:30, [PHONE]' });
  });

  it('are written, changed and deleted by whoever manages integrations, in their organisation only', async () => {
    const { orgId, owner, agent } = await shop();
    const other = await shop();

    const [written] = await owner.agents.evals.createCases({
      agentId: agent.id,
      cases: [{ title: 'Price', customerMessage: 'How much is the blue shirt?' }],
    });

    expect(written).toMatchObject({
      expectedOutcome: 'any',
      checks: [],
      sourceConversationId: null,
    });

    const changed = await owner.agents.evals.updateCase({
      id: written?.id ?? '',
      expectedOutcome: 'answer',
      checks: [
        { type: 'contains', value: '₮' },
        { type: 'not_contains', value: 'sorry' },
      ],
    });

    expect(changed).toMatchObject({ title: 'Price', expectedOutcome: 'answer' });
    expect(changed.checks).toHaveLength(2);

    expect(await other.owner.agents.evals.listCases({ agentId: agent.id })).toEqual([]);
    await expect(
      other.owner.agents.evals.deleteCase({ id: written?.id ?? '' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      other.owner.agents.evals.createCases({
        agentId: agent.id,
        cases: [{ title: 'x', customerMessage: 'x' }],
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const viewer = clientAs(orgId, [PERMISSIONS.integrationView]);

    await expect(viewer.agents.evals.listCases({ agentId: agent.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(viewer.agents.evals.mine({})).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await owner.agents.evals.deleteCase({ id: written?.id ?? '' });
    expect(await owner.agents.evals.listCases({ agentId: agent.id })).toEqual([]);
  });
});
