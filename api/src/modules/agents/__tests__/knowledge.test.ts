import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { serve } from '#/test/http.ts';
import { clientAs } from '#/test/member.ts';
import { fakeCoreSessions } from '#/test/session.ts';

const api = serve('/api/agents/customer');

let tokens: Awaited<ReturnType<typeof fakeCoreSessions>>;

beforeAll(async () => {
  tokens = await fakeCoreSessions();
});

const Found = z.object({
  data: z.array(z.object({ title: z.string(), text: z.string(), url: z.string().nullable() })),
});

/** What core asks of `orgId`'s agent `instance`, signed as core signs it. */
const ask = async (
  orgId: string,
  path: string,
  instance: string,
  rest: Record<string, unknown> = {},
) => {
  const request = { orgId, key: 'customer', instance, conversation: 'conversation-1', ...rest };

  return api.post(path, request, await tokens.agent(JSON.stringify(request), orgId));
};

const search = async (orgId: string, instance: string, query: string) =>
  Found.parse((await ask(orgId, '/knowledge', instance, { query })).body).data;

const setup = async (orgId: string, instance: string) =>
  z
    .looseObject({ instructions: z.string(), portalId: z.string().nullable() })
    .parse((await ask(orgId, '/setup', instance)).body);

/** An organisation with an agent, and a knowledge base whose articles `write` adds. */
const shop = async () => {
  const orgId = `org-${randomUUID()}`;
  const owner = clientAs(orgId);

  const shelf = async (title: string) => {
    const topic = await owner.knowledgebase.topics.create({ title });

    const category = await owner.knowledgebase.categories.create({
      topicId: topic.id,
      title: 'General',
    });

    const write = (
      name: string,
      content: string,
      rest: { isPrivate?: boolean; draft?: boolean } = {},
    ) =>
      owner.knowledgebase.articles.create({
        categoryId: category.id,
        title: name,
        content,
        isPrivate: rest.isPrivate ?? false,
        status: rest.draft ? 'draft' : 'publish',
      });

    return { topicId: topic.id, write };
  };

  const agentNamed = (name: string) => owner.agents.create({ name, instructions: 'Be short.' });

  return { orgId, owner, shelf, agentNamed };
};

describe('what an agent looks up', () => {
  it('is the published public articles of its knowledge bases, never a staff-only one', async () => {
    const { orgId, owner, shelf, agentNamed } = await shop();
    const help = await shelf('Help center');
    const agent = await agentNamed('Shop assistant');

    await help.write('Delivery times', '<p>Delivery takes two days.</p>');
    await help.write('Delivery costs us', '<p>Delivery costs us 2,000₮.</p>', { isPrivate: true });
    await help.write('Delivery next year', '<p>Delivery by drone.</p>', { draft: true });

    const old = await help.write('Delivery before', '<p>Delivery took a week.</p>');

    await owner.knowledgebase.articles.update({ id: old.id, status: 'archived' });
    await owner.agents.attach({ id: agent.id, topicId: help.topicId });

    expect(await search(orgId, agent.id, 'delivery')).toEqual([
      { title: 'Delivery times', text: 'Delivery takes two days.', url: null },
    ]);
  });

  it('takes in a staff-only article only when it is attached itself, and only while published', async () => {
    const { orgId, owner, shelf, agentNamed } = await shop();
    const files = await shelf('Files');
    const [agent, other] = [await agentNamed('Shop assistant'), await agentNamed('Other')];
    const prices = await files.write('Prices.pdf', '<p>Jacket 189,000₮</p>', { isPrivate: true });

    await files.write('Salaries', '<p>Jacket makers earn well.</p>', { isPrivate: true });
    await owner.agents.attach({ id: agent.id, articleId: prices.id });
    await owner.agents.attach({ id: other.id, topicId: files.topicId });

    expect(await search(orgId, agent.id, 'jacket')).toEqual([
      { title: 'Prices.pdf', text: 'Jacket 189,000₮', url: null },
    ]);
    expect(await search(orgId, other.id, 'jacket')).toEqual([]);

    await owner.knowledgebase.articles.update({ id: prices.id, status: 'draft' });
    expect(await search(orgId, agent.id, 'jacket')).toEqual([]);
  });

  it('is none of another agent’s or another organisation’s, and nothing once detached', async () => {
    const { orgId, owner, shelf, agentNamed } = await shop();
    const stranger = await shop();
    const help = await shelf('Help center');
    const [agent, other] = [await agentNamed('Shop assistant'), await agentNamed('Other')];
    const theirs = await stranger.agentNamed('Theirs');

    await help.write('Delivery', '<p>Two days.</p>');

    const [row] = await owner.agents.attach({ id: agent.id, topicId: help.topicId });

    // Attaching it again adds nothing.
    expect(await owner.agents.attach({ id: agent.id, topicId: help.topicId })).toHaveLength(1);
    expect(await search(orgId, other.id, 'delivery')).toEqual([]);
    expect(await search(stranger.orgId, agent.id, 'delivery')).toEqual([]);
    await expect(
      stranger.owner.agents.attach({ id: theirs.id, topicId: help.topicId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(stranger.owner.agents.get({ id: agent.id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    if (!row) throw new Error('nothing attached');

    await owner.agents.detach({ id: agent.id, knowledgeId: row.id });
    expect(await search(orgId, agent.id, 'delivery')).toEqual([]);
  });

  it('comes as the five passages that answer best, from a help center with its address', async () => {
    const { orgId, owner, shelf, agentNamed } = await shop();
    const help = await shelf('Help center');
    const agent = await agentNamed('Shop assistant');
    const center = await owner.helpCenters.create({ title: 'Help', kbTopicId: help.topicId });
    const filler = `<p>${'Our shop sells warm clothes. '.repeat(50)}</p>`;

    const article = await help.write(
      'Returns',
      `${filler.repeat(8)}<p>Return a jacket within 14 days.</p>${filler.repeat(8)}`,
    );

    await owner.agents.attach({ id: agent.id, topicId: help.topicId });

    const found = await search(orgId, agent.id, 'return jacket shop');

    expect(found).toHaveLength(5);
    expect(found[0]?.text).toContain('Return a jacket within 14 days.');
    expect(found.every(({ text }) => text.length <= 1500)).toBe(true);
    expect(found[0]?.url).toBe(`${center.siteUrl}/articles/${article.id}`);
  });

  it('is answered to core alone', async () => {
    const { orgId, agentNamed } = await shop();
    const agent = await agentNamed('Shop assistant');
    const request = { orgId, key: 'customer', instance: agent.id, conversation: 'c', query: 'x' };
    const forged = await tokens.agent(JSON.stringify({ ...request, query: 'y' }), orgId);

    expect((await api.post('/knowledge', request)).status).toBe(401);
    expect((await api.post('/knowledge', request, forged)).status).toBe(401);
    expect((await api.post('/setup', request)).status).toBe(401);
    // A member's own chat in core's assistant would read what customers' agents may.
    expect((await ask(orgId, '/setup', agent.id, { userId: 'user-1' })).status).toBe(403);
  });
});

describe('what an agent is told', () => {
  it('is its instructions and the titles it can look up, cut to what core takes', async () => {
    const { orgId, owner, shelf, agentNamed } = await shop();
    const help = await shelf('Help center');
    const agent = await agentNamed('Shop assistant');

    expect((await setup(orgId, agent.id)).instructions).toBe('Be short.');

    const prices = await help.write('Prices.pdf', '<p>Jacket</p>', { isPrivate: true });
    const draft = await help.write('Soon', '<p>Soon</p>', { draft: true });

    await owner.agents.attach({ id: agent.id, topicId: help.topicId });
    await owner.agents.attach({ id: agent.id, articleId: prices.id });
    await owner.agents.attach({ id: agent.id, articleId: draft.id });

    const { instructions } = await setup(orgId, agent.id);

    expect(instructions).toContain('Help center');
    expect(instructions).toContain('Prices.pdf');
    expect(instructions).not.toContain('Soon');

    await owner.agents.update({ id: agent.id, instructions: 'x'.repeat(12_000) });
    expect((await setup(orgId, agent.id)).instructions).toHaveLength(12_000);
    expect((await ask(orgId, '/setup', 'no-such-agent')).status).toBe(404);
  });
});

describe('what an agent may look up', () => {
  it('is picked by a member who reads the knowledge base themselves', async () => {
    const { orgId, shelf, agentNamed } = await shop();
    const help = await shelf('Help center');
    const agent = await agentNamed('Shop assistant');
    const manager = clientAs(orgId, [PERMISSIONS.integrationManage]);

    await expect(
      manager.agents.attach({ id: agent.id, topicId: help.topicId }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
