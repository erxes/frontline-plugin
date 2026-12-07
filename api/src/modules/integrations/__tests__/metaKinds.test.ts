import { describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';
import {
  conversationWith,
  fakeProviders,
  fixture,
  graphApi,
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

const filterOf = (...kinds: string[]) =>
  JSON.stringify({ match: 'all', rules: [{ path: 'subject.kind', op: 'in', value: kinds }] });

describe('Facebook inbox kinds', () => {
  it('separates post comments from Messenger in the list and unread counts', async () => {
    fakeProviders(graphApi);

    const orgId = 'org-fb-kinds';
    const { owner, integration } = await connectMeta(orgId, 'facebook');

    const kinds = async () =>
      (await owner.conversations.counts({})).channels.find(
        (channel) => channel.id === integration.channelId,
      )?.kinds;

    expect(await kinds()).toEqual([
      { kind: 'facebook', unread: 0 },
      { kind: 'facebook-post', unread: 0 },
    ]);

    // One recorded delivery contains comments on a post and a Messenger chat.
    const raw = fixture('meta-feed.json');

    expect(await deliver('/meta', raw, signedByMeta(raw))).toBe(200);
    expect(await deliver('/meta', raw, signedByMeta(raw))).toBe(200);

    const post = await conversationWith(orgId, 'comment:page-1_post-9:asid-7');
    const chat = await conversationWith(orgId, 'psid-2');

    // Each conversation carries its inbox kind, so the UI reads it without parsing the thread.
    expect((await owner.conversations.get({ id: post })).kind).toBe('facebook-post');
    expect((await owner.conversations.get({ id: chat })).kind).toBe('facebook');

    expect(await kinds()).toEqual([
      { kind: 'facebook', unread: 1 },
      { kind: 'facebook-post', unread: 1 },
    ]);
    expect(await owner.conversations.counts({})).toMatchObject({
      unread: 2,
      channels: [expect.objectContaining({ unread: 2 })],
    });

    for (const { kind, id } of [
      { kind: 'facebook', id: chat },
      { kind: 'facebook-post', id: post },
    ]) {
      const listed = await owner.conversations.list({
        channelId: integration.channelId,
        filter: filterOf(kind),
      });

      expect(listed.totalCount).toBe(1);
      expect(listed.conversations.map((row) => row.id)).toEqual([id]);
    }

    expect(
      (await owner.conversations.list({ filter: filterOf('facebook', 'facebook-post') }))
        .totalCount,
    ).toBe(2);

    // Reading a post changes only its count; its thread still appears under Facebook Post.
    await owner.conversations.markRead({ id: post });
    await owner.conversations.setStatus({ ids: [chat], status: 'resolved' });

    expect(await kinds()).toEqual([
      { kind: 'facebook', unread: 0 },
      { kind: 'facebook-post', unread: 0 },
    ]);
    expect(
      (await owner.conversations.list({ filter: filterOf('facebook-post') })).conversations.map(
        (row) => row.id,
      ),
    ).toEqual([post]);
    expect((await owner.conversations.list({ filter: filterOf('facebook') })).totalCount).toBe(0);

    await owner.integrations.update({ id: integration.id, isActive: false });
    expect(await kinds()).toEqual([]);
  });

  it('keeps Facebook kinds scoped to the organisation, channel membership and inbox permission', async () => {
    fakeProviders(graphApi);

    const orgId = 'org-fb-kind-access';
    const { integration } = await connectMeta(orgId, 'facebook');
    const raw = fixture('meta-feed.json');

    expect(await deliver('/meta', raw, signedByMeta(raw))).toBe(200);

    const outsiders = [
      clientAs('org-fb-kinds-other'),
      clientAs(orgId, [PERMISSIONS.inboxView, PERMISSIONS.inboxAll], 'outsider'),
    ];

    for (const outsider of outsiders) {
      expect(await outsider.conversations.counts({})).toMatchObject({ unread: 0, channels: [] });
      expect(
        (
          await outsider.conversations.list({
            channelId: integration.channelId,
            filter: filterOf('facebook-post'),
          })
        ).totalCount,
      ).toBe(0);
    }

    const refused = clientAs(orgId, []);

    await expect(refused.conversations.counts({})).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      refused.conversations.list({ filter: filterOf('facebook-post') }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('uses the same source kinds in reports and the inbox links they open', async () => {
    fakeProviders(graphApi);

    const orgId = 'org-fb-kind-reports';
    const { owner } = await connectMeta(orgId, 'facebook');
    const raw = fixture('meta-feed.json');

    expect(await deliver('/meta', raw, signedByMeta(raw))).toBe(200);

    const post = await owner.conversations.get({
      id: await conversationWith(orgId, 'comment:page-1_post-9:asid-7'),
    });

    const period = {
      from: new Date(post.createdAt.getTime() - 60_000),
      to: new Date(post.createdAt.getTime() + 60_000),
      timeZone: 'Asia/Ulaanbaatar',
    };

    expect(await owner.reports.conversations(period)).toMatchObject({
      started: 2,
      sources: [
        { kind: 'facebook', count: 1 },
        { kind: 'facebook-post', count: 1 },
      ],
    });
    expect(
      await owner.reports.conversations({ ...period, filter: filterOf('facebook-post') }),
    ).toMatchObject({ started: 1, sources: [{ kind: 'facebook-post', count: 1 }] });
  });
});
