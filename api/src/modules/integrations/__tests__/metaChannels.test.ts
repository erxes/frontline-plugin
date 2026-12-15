import { describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';
import {
  conversationWith,
  fakeProviders,
  fixture,
  graphApi,
  type ProviderCall,
  serve,
  signedByMeta,
} from './fakes.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectMeta, deliver } = serve();

const inChannels = (...channelIds: string[]) =>
  JSON.stringify({
    match: 'all',
    rules: [{ path: 'subject.channelId', op: 'in', value: channelIds }],
  });

const ids = (listed: { conversations: { id: string }[] }) =>
  listed.conversations.map((row) => row.id).toSorted();

describe('a Facebook page in several channels', () => {
  it("shows the page's chats and post comments once, in every channel it is in", async () => {
    fakeProviders(graphApi);

    const orgId = 'org-fb-shared';
    const { owner, account, integration: home } = await connectMeta(orgId, 'facebook');
    const second = await owner.channels.create({ name: 'Reception' });

    const added = await owner.integrations.create({
      channelId: second.id,
      kind: 'facebook',
      name: 'Hospital page',
      config: { accountId: account.id },
    });

    // The same page twice in one channel would show nothing more.
    await expect(
      owner.integrations.create({
        channelId: second.id,
        kind: 'facebook',
        name: 'Again',
        config: { accountId: account.id },
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const raw = fixture('meta-feed.json');

    expect(await deliver('/meta', raw, signedByMeta(raw))).toBe(200);

    const chat = await conversationWith(orgId, 'psid-2');
    const post = await conversationWith(orgId, 'comment:page-1_post-9:asid-7');

    // Each thread is one conversation, kept with the page's first integration.
    const all = await owner.conversations.list({});

    expect(all.totalCount).toBe(2);
    expect(all.conversations.map((row) => row.integrationId)).toEqual([home.id, home.id]);

    await owner.channels.addMembers({ id: second.id, userIds: ['reception-agent'] });

    const agent = clientAs(orgId, [PERMISSIONS.inboxView, PERMISSIONS.inboxAll], 'reception-agent');

    expect(ids(await agent.conversations.list({}))).toEqual([chat, post].toSorted());
    expect(ids(await agent.conversations.list({ channelId: second.id }))).toEqual(
      [chat, post].toSorted(),
    );
    expect((await agent.conversations.get({ id: chat })).id).toBe(chat);
    expect(await agent.channels.inboxes({ conversationId: chat })).toMatchObject([
      { id: second.id, kinds: ['facebook'] },
    ]);
    expect((await agent.conversations.list({ channelId: home.channelId })).totalCount).toBe(0);
    expect(await agent.conversations.counts({ channelId: home.channelId })).toMatchObject({
      unread: 0,
      awaitingResponse: 0,
      channels: [{ id: second.id, unread: 2 }],
    });

    // The channel filter and the sidebar count the page's threads in each channel.
    expect(await owner.conversations.counts({})).toMatchObject({
      unread: 2,
      awaitingResponse: 2,
      channels: [expect.objectContaining({ unread: 2 }), expect.objectContaining({ unread: 2 })],
    });
    expect(
      (await agent.conversations.list({ filter: inChannels(home.channelId) })).totalCount,
    ).toBe(0);
    expect((await owner.conversations.list({ filter: inChannels(second.id) })).totalCount).toBe(2);
    expect(
      (await owner.conversations.list({ filter: inChannels(home.channelId) })).totalCount,
    ).toBe(2);
    expect((await agent.conversations.counts({})).channels).toEqual([
      expect.objectContaining({
        id: second.id,
        unread: 2,
        kinds: [
          { kind: 'facebook', unread: 1 },
          { kind: 'facebook-post', unread: 1 },
        ],
      }),
    ]);

    // A member of the second channel works the same conversation the first channel sees.
    await agent.conversations.messages.create({
      conversationId: chat,
      content: 'Seen',
      internal: true,
    });
    expect((await owner.conversations.get({ id: chat })).messageCount).toBe(2);

    // A member of neither channel sees none of it.
    const outsider = clientAs(orgId, [PERMISSIONS.inboxView, PERMISSIONS.inboxAll], 'outsider');

    expect((await outsider.conversations.list({})).totalCount).toBe(0);
    await expect(outsider.conversations.get({ id: chat })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    // Archiving the page in the second channel takes its conversations out of it.
    await owner.integrations.update({ id: added.id, isActive: false });
    expect((await agent.conversations.list({})).totalCount).toBe(0);
    expect((await owner.conversations.list({ channelId: home.channelId })).totalCount).toBe(2);
  });

  it('adds a page to every channel checked at once, or to none when one has it already', async () => {
    fakeProviders(graphApi);

    const orgId = 'org-fb-add-many';
    const { owner, account, integration: home } = await connectMeta(orgId, 'facebook');
    const reception = await owner.channels.create({ name: 'Reception' });
    const surgery = await owner.channels.create({ name: 'Surgery' });
    const page = { kind: 'facebook', name: 'Hospital page', config: { accountId: account.id } };

    const channelsOfPage = async () =>
      (await owner.integrations.list({}))
        .filter((row) => row.config.accountId === account.id)
        .map((row) => row.channelId)
        .toSorted();

    await expect(
      owner.integrations.addToChannels({ ...page, channelIds: [reception.id, home.channelId] }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await channelsOfPage()).toEqual([home.channelId]);

    const added = await owner.integrations.addToChannels({
      ...page,
      channelIds: [reception.id, surgery.id],
    });

    expect(added.map((row) => row.channelId)).toEqual([reception.id, surgery.id]);
    expect(await channelsOfPage()).toEqual([home.channelId, reception.id, surgery.id].toSorted());

    // Only a channel's admin adds to it.
    await owner.channels.addMembers({ id: reception.id, userIds: ['reception-agent'] });
    await expect(
      clientAs(orgId, [PERMISSIONS.channelView], 'reception-agent').integrations.addToChannels({
        ...page,
        channelIds: [reception.id],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

/** Meta with two pages for the login, Shop with its Instagram account and Cafe; meta-relay takes every call. */
const twoPages = (call: ProviderCall) => {
  if (call.url.hostname === 'relay.example') return new Response(null);

  if (!call.url.pathname.endsWith('/me/accounts')) return graphApi(call);

  return {
    data: [
      {
        id: 'page-1',
        name: 'Shop',
        access_token: 'page-token-1',
        instagram_business_account: { id: 'ig-1', username: 'shop.mn' },
      },
      { id: 'page-2', name: 'Cafe', access_token: 'page-token-2' },
    ],
  };
};

describe('connecting Facebook from a channel', () => {
  it('adds only the pages its admin picks, once each', async () => {
    fakeProviders(twoPages);

    const owner = clientAs('org-pick-pages');
    const channel = await owner.channels.create({ name: 'Shop support' });

    expect((await owner.integrations.meta.pages({ connectionId: 'fb-conn' })).data).toEqual([
      { id: 'page-1', name: 'Shop', instagram: 'shop.mn' },
      { id: 'page-2', name: 'Cafe', instagram: null },
    ]);

    // The pages that connect are picked.
    await expect(
      owner.integrations.meta.connect({
        connectionId: 'fb-conn',
        channelId: channel.id,
        pageIds: [],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    const picked = { connectionId: 'fb-conn', channelId: channel.id, pageIds: ['page-1'] };
    const { accounts } = await owner.integrations.meta.connect(picked);

    expect(accounts.map((account) => account.externalId).toSorted()).toEqual(['ig-1', 'page-1']);

    // Picking the same page again adds nothing.
    await owner.integrations.meta.connect(picked);

    const inChannel = (await owner.integrations.list({})).filter(
      (integration) => integration.channelId === channel.id,
    );

    expect(inChannel.map((integration) => integration.kind).toSorted()).toEqual([
      'facebook',
      'instagram',
    ]);
  });
});
