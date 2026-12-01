import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { withOrg } from '#/db/client.ts';
import { channels } from '#/db/schema.ts';
import { tags } from '#/db/tags.ts';
import { clientAs } from '#/test/member.ts';
import type * as CoreModule from '#/core.ts';

type Line = {
  id: string;
  targetType: string;
  targetId: string;
  source: string;
  actorId: string | null;
  occurredAt: Date;
  entityType: string | null;
  entityId: string | null;
  data: Record<string, unknown>;
  dedupeKey: string;
  summary: string;
};

// Core's activities, kept in memory: what the loader's events left, and what the import adds.
const timeline = vi.hoisted(() => ({ lines: [] as Line[] }));

vi.mock('#/core.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof CoreModule>();

  return {
    ...actual,
    core: {
      ...actual.core,
      forOrg: () => ({
        activities: {
          list: async (query: {
            targetType: string;
            targetId: string;
            actorId: string;
            from: string;
            to: string;
          }) => ({
            data: timeline.lines.filter(
              (line) =>
                line.targetType === query.targetType &&
                line.targetId === query.targetId &&
                line.actorId === query.actorId &&
                line.occurredAt >= new Date(query.from) &&
                line.occurredAt <= new Date(query.to),
            ),
            pageInfo: { hasNextPage: false, endCursor: null },
          }),
          remove: async ({ id }: { id: string }) => {
            timeline.lines = timeline.lines.filter((line) => line.id !== id);

            return { removed: true };
          },
          create: async (
            input: Omit<Line, 'id' | 'occurredAt' | 'source' | 'actorId'> & {
              occurredAt: string;
              actorUserId?: string;
            },
          ) => {
            if (timeline.lines.some((line) => line.dedupeKey === input.dedupeKey))
              return { created: false };

            timeline.lines.push({
              ...input,
              id: `line-${timeline.lines.length + 1}`,
              source: 'frontline',
              actorId: input.actorUserId ?? null,
              occurredAt: new Date(input.occurredAt),
            });

            return { created: true };
          },
        },
      }),
    },
  };
});

const loaderLine = (id: string, entityId: string, actorId: string, at: Date): Line => ({
  id,
  targetType: 'frontline.channel',
  targetId: entityId,
  source: 'frontline',
  actorId,
  occurredAt: at,
  entityType: 'frontline.channel',
  entityId,
  data: {},
  dedupeKey: `event:${id}:record`,
  summary: 'Created Front desk',
});

describe('giving imported records their old creator and time', () => {
  it("swaps the loader's timeline lines for the old ones, once", async () => {
    const orgId = 'org-origin';
    const owner = clientAs(orgId);
    const channel = await owner.channels.create({ name: 'Front desk' });
    const tag = await owner.tags.create({ name: 'VIP', type: 'conversation' });

    const loaded = await withOrg(orgId, (tx) =>
      tx
        .select({ createdAt: channels.createdAt })
        .from(channels)
        .where(eq(channels.id, channel.id)),
    );

    const loadedAt = loaded[0]?.createdAt ?? new Date();
    const later = new Date(loadedAt.getTime() + 3_600_000);

    timeline.lines = [
      loaderLine('made', channel.id, `user-${orgId}`, loadedAt),
      // A member's change after the import stays.
      loaderLine('renamed', channel.id, `user-${orgId}`, later),
    ];

    const records = [
      {
        kind: 'channel' as const,
        id: channel.id,
        createdAt: '2026-05-22T04:56:57.000Z',
        createdBy: 'old-admin',
        history: [
          {
            key: 'members',
            type: 'members_added',
            summary: 'Added Saraa',
            occurredAt: '2026-05-23T00:00:00.000Z',
            userId: null,
          },
        ],
      },
      { kind: 'tag' as const, id: tag.id, createdAt: '2025-08-06T00:00:00.000Z', createdBy: null },
    ];

    expect(await owner.imports.restamp({ records })).toEqual({ updated: 2, removed: 1, added: 2 });
    expect(await owner.imports.restamp({ records })).toEqual({ updated: 2, removed: 0, added: 0 });

    expect(timeline.lines.map((line) => [line.summary, line.actorId])).toEqual([
      ['Created Front desk', `user-${orgId}`],
      ['Created Front desk', 'old-admin'],
      ['Added Saraa', null],
    ]);
    expect(timeline.lines[1]?.occurredAt.toISOString()).toBe('2026-05-22T04:56:57.000Z');
    expect(timeline.lines[2]?.occurredAt.toISOString()).toBe('2026-05-23T00:00:00.000Z');

    const [row] = await withOrg(orgId, (tx) =>
      tx
        .select({ createdAt: channels.createdAt, createdBy: channels.createdBy })
        .from(channels)
        .where(eq(channels.id, channel.id)),
    );

    const [tagRow] = await withOrg(orgId, (tx) =>
      tx.select({ createdBy: tags.createdBy }).from(tags).where(eq(tags.id, tag.id)),
    );

    expect(row).toEqual({
      createdAt: new Date('2026-05-22T04:56:57.000Z'),
      createdBy: 'old-admin',
    });
    expect(tagRow).toEqual({ createdBy: '' });
  });

  it('is for owners only', async () => {
    const agent = clientAs('org-origin-agent', ['frontline.channel.view'], 'agent');

    await expect(
      agent.imports.restamp({
        records: [{ kind: 'tag', id: 'x', createdAt: '2025-01-01T00:00:00Z', createdBy: null }],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
