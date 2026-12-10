import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { fileIdOf } from '#/coreFile.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { agentKnowledge } from '#/db/agents.ts';
import { type Tx, withOrg } from '#/db/client.ts';
import { kbArticles, kbCategories, kbTopics } from '#/db/schema.ts';
import { Attachment } from '#/db/table.ts';
import { writesWithCore } from '#/orpc.ts';
import { articleFromFile } from '../knowledgebase/fileText.ts';
import { agentFor } from './agents.ts';
import { Knowledge, knowledgeOf } from './knowledge.ts';

/** The code of the knowledge base, and of its category, that keep the files agents are given. */
const FILES = 'agent-files';

const Input = z.object({ id: z.string(), file: Attachment });

const read = async (member: PluginMember, { id, file }: z.output<typeof Input>) => {
  if (!member.can(PERMISSIONS.kbArticleManage))
    throw new ORPCError('FORBIDDEN', {
      message: `You need the ${PERMISSIONS.kbArticleManage} permission`,
    });

  await withOrg(member.orgId, (tx) => agentFor(tx, id));

  return articleFromFile(member.orgId, fileIdOf(file.url) ?? '');
};

/** The category agents' files are filed in, made with its knowledge base the first time. */
export const filesCategory = async (
  tx: Tx,
  { orgId, userId }: Pick<PluginMember, 'orgId' | 'userId'>,
) => {
  const row = { orgId, code: FILES, createdBy: userId };

  await tx
    .insert(kbTopics)
    .values({ ...row, title: 'AI agent files' })
    .onConflictDoNothing();

  const [topic] = await tx
    .select({ id: kbTopics.id })
    .from(kbTopics)
    .where(eq(kbTopics.code, FILES));

  if (!topic) throw new ORPCError('INTERNAL_SERVER_ERROR');

  await tx
    .insert(kbCategories)
    .values({ ...row, topicId: topic.id, title: 'Files' })
    .onConflictDoNothing();

  const [category] = await tx
    .select({ id: kbCategories.id })
    .from(kbCategories)
    .where(eq(kbCategories.code, FILES));

  if (!category) throw new ORPCError('INTERNAL_SERVER_ERROR');

  return category.id;
};

/** The file becomes a private article, which no site shows, and only this agent looks it up. */
const addFile = writesWithCore(PERMISSIONS.integrationManage, Input, read)
  .route({ summary: 'Give a customer agent a PDF, Word or Excel file to look things up in' })
  .output(z.array(Knowledge))
  .handler(async ({ input: { id, file }, context: { tx, member, fromCore } }) => {
    const row = { orgId: member.orgId, createdBy: member.userId };

    const [article] = await tx
      .insert(kbArticles)
      .values({
        ...row,
        ...fromCore,
        categoryId: await filesCategory(tx, member),
        status: 'publish',
        publishedAt: new Date(),
        isPrivate: true,
        attachments: [file],
      })
      .returning({ id: kbArticles.id });

    if (!article) throw new ORPCError('INTERNAL_SERVER_ERROR');

    await tx.insert(agentKnowledge).values({ ...row, agentId: id, articleId: article.id });

    return knowledgeOf(tx, id);
  });

export const agentFileProcedures = { addFile };
