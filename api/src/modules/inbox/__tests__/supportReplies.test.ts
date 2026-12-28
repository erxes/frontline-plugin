import { createRouterClient } from '@orpc/server';
import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { serve as serveProviders } from '#/modules/integrations/__tests__/fakes.ts';
import { router } from '#/router.ts';
import { answeredBy } from '#/test/agents.ts';
import { serve } from '#/test/http.ts';
import { clientAs, memberOf } from '#/test/member.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('#/modules/integrations/__tests__/standIns.ts')).coreStandIn(
    await importOriginal(),
  ),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('#/modules/integrations/__tests__/standIns.ts')).sdkStandIn(await importOriginal()),
);

const messenger = serve('/api/public/messenger');
const { coreEvent } = serveProviders();
const Connected = z.looseObject({ token: z.string() });

/** erxes support on a visit, as core signs them in: an owner, marked. */
const supportIn = (orgId: string) =>
  createRouterClient(router, {
    context: { member: { ...memberOf(orgId, undefined, 'visitor', 'owner'), support: true } },
  });

/** A conversation a visitor started in the owner's channel, which support doesn't belong to. */
const setUp = async (orgId: string) => {
  const owner = clientAs(orgId);
  const channel = await owner.channels.create({ name: 'Shop', memberIds: [] });

  const integration = await owner.integrations.create({
    channelId: channel.id,
    kind: 'messenger',
    name: 'Website',
  });

  const { token } = Connected.parse(
    (await messenger.post('/connect', { key: integration.publicKey })).body,
  );

  await messenger.post('/messages', { content: 'Where is my order?' }, token);

  const [conversation] = (await owner.conversations.list({})).conversations;

  return { owner, channel, integration, id: conversation?.id ?? '', support: supportIn(orgId) };
};

const refused = { code: 'FORBIDDEN', message: "erxes support can't write to customers" };

describe('erxes support on a visit', () => {
  it('reads channels and messages, and leaves notes', async () => {
    const { channel, id, support } = await setUp('org-sup-a');

    expect((await support.channels.list({})).channels.map((row) => row.id)).toContain(channel.id);
    expect((await support.conversations.messages.list({ conversationId: id })).messages).toEqual([
      expect.objectContaining({ content: 'Where is my order?' }),
    ]);
    await expect(
      support.conversations.messages.create({
        conversationId: id,
        content: 'Token expired',
        internal: true,
      }),
    ).resolves.toMatchObject({ internal: true });
  });

  it("can't write to a customer in a conversation", async () => {
    const { owner, id, support } = await setUp('org-sup-b');
    const { messages } = support.conversations;
    const sent = await owner.conversations.messages.create({ conversationId: id, content: 'Hi' });

    await expect(messages.create({ conversationId: id, content: 'Hello' })).rejects.toMatchObject(
      refused,
    );
    await expect(messages.retry({ id: sent.id })).rejects.toMatchObject(refused);
    await expect(messages.react({ id: sent.id, emoji: '👍' })).rejects.toMatchObject(refused);
    await expect(support.conversations.typing({ id })).rejects.toMatchObject(refused);

    // Nothing went: the team's answer is still the last word.
    expect((await owner.conversations.messages.list({ conversationId: id })).messages).toHaveLength(
      2,
    );
  });

  it("can't send what a shadow agent drafted, and leaves the draft to the team", async () => {
    const { owner, integration, id, support } = await setUp('org-sup-d');
    const agentId = await answeredBy(owner, integration.id);

    await owner.integrations.setAgent({ id: integration.id, mode: 'shadow' });
    await coreEvent('org-sup-d', 'ev-sup-d', 'core.plugin_agent.finished', {
      plugin: 'frontline',
      key: 'customer',
      instance: agentId,
      conversation: id,
      answer: 'It ships today.',
      blocks: [],
    });

    await expect(support.conversations.sendAgentDraft({ id })).rejects.toMatchObject(refused);

    expect(await owner.conversations.agentDraft({ id })).toMatchObject({
      content: 'It ships today.',
    });
    expect((await owner.conversations.messages.list({ conversationId: id })).messages).toHaveLength(
      1,
    );
  });

  it("can't send mail or a drafted one, private replies, page posts or ticket comments", async () => {
    const { conversations, integrations, tickets } = supportIn('org-sup-c');
    const mail = { to: ['a@example.mn'], subject: 'Hi', content: 'Hello' };

    await expect(
      integrations.mail.compose({ integrationId: 'any', ...mail }),
    ).rejects.toMatchObject(refused);
    await expect(integrations.mail.forward({ messageId: 'any', ...mail })).rejects.toMatchObject(
      refused,
    );
    await expect(
      integrations.meta.privateReply({ conversationId: 'any', message: 'Hello' }),
    ).rejects.toMatchObject(refused);
    await expect(
      integrations.meta.posts.create({ accountId: 'any', message: 'Hello' }),
    ).rejects.toMatchObject(refused);
    await expect(
      integrations.meta.posts.comment({ accountId: 'any', postId: 'any', message: 'Hello' }),
    ).rejects.toMatchObject(refused);
    await expect(conversations.mailDrafts.send({ id: 'any' })).rejects.toMatchObject(refused);
    await expect(conversations.mailDrafts.remove({ id: 'any' })).rejects.toMatchObject(refused);
    await expect(
      conversations.mailDrafts.update({ id: 'any', subject: 'Hi', content: 'Hello' }),
    ).rejects.toMatchObject(refused);
    await expect(tickets.addComment({ ticketId: 'any', body: 'Hello' })).rejects.toMatchObject(
      refused,
    );
  });
});
