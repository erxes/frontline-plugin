import { ORPCError, type ORPCErrorConstructorMap } from '@orpc/server';
import { and, desc, eq, getTableColumns, ilike, inArray, or, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Tx, uniqueViolation } from '#/db/client.ts';
import {
  KB_CATEGORY_CODE_INDEX,
  KB_TOPIC_CODE_INDEX,
  kbArticles,
  kbCategories,
  kbTopics,
} from '#/db/schema.ts';
import { Blank } from '../fields.ts';
import { likeText } from '../filter.ts';
import { published } from '../shownFiles.ts';

const { orgId: topicOrg, ...topicColumns } = getTableColumns(kbTopics);
const { orgId: categoryOrg, ...categoryColumns } = getTableColumns(kbCategories);

/** What procedures return: the rows without `org_id`, which the caller already knows. */
export { categoryColumns, topicColumns };

/** The longest body an article takes, in characters of HTML. */
export const CONTENT_MAX = 1_000_000;

/** A short code for embeds and links, unique in the organisation. */
export const Code = Blank(100);

/** The failures a client can branch on: `isDefinedError(error) && error.code === ...`. */
export const kbErrors = {
  CODE_TAKEN: {
    status: 409,
    message: 'Another record has this code',
    data: z.object({ code: z.string() }),
  },
};

/** Postgres's 23505 on a code index becomes CODE_TAKEN; any other error passes on. */
export const codeTaken =
  (errors: ORPCErrorConstructorMap<typeof kbErrors>, code: string | null | undefined) =>
  (error: unknown): never => {
    const index = uniqueViolation(error);

    if (code && (index === KB_TOPIC_CODE_INDEX || index === KB_CATEGORY_CODE_INDEX))
      throw errors.CODE_TAKEN({ data: { code } });

    throw error;
  };

/** The topic, or NOT_FOUND. `lock` holds it, so changes to its category tree run one at a time. */
export const topicFor = async (tx: Tx, id: string, { lock = false } = {}) => {
  const query = tx.select(topicColumns).from(kbTopics).where(eq(kbTopics.id, id));
  const [topic] = await (lock ? query.for('update') : query);

  if (!topic) throw new ORPCError('NOT_FOUND', { message: 'No such topic' });

  return topic;
};

/** Holds the topics, in id order so two moves between the same topics can't deadlock. */
export const lockTopics = async (tx: Tx, ids: string[]) => {
  await tx
    .select({ id: kbTopics.id })
    .from(kbTopics)
    .where(inArray(kbTopics.id, ids))
    .orderBy(kbTopics.id)
    .for('update');
};

/** A search's first ten words, each once and ignoring case, without the punctuation around them. */
export const wordsOf = (term: string) =>
  [
    ...new Set(
      term
        .toLowerCase()
        .split(/\s+/)
        .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
        .filter(Boolean),
    ),
  ].slice(0, 10);

const inTitle = (pattern: string) => ilike(kbArticles.title, pattern);

const anywhere = (pattern: string) =>
  or(inTitle(pattern), ilike(kbArticles.summary, pattern), ilike(kbArticles.plainText, pattern));

/**
 * Which of the articles `among` a search finds, the published public ones unless it says, and in
 * what order. An article holds a word when its title, summary or text does, ignoring case and the body's tags, and it needs one of
 * them. Articles with more words in the title come first, then those with more words anywhere,
 * then the newest.
 */
export const articleSearch = (term: string, among: SQL | undefined = published) => {
  const words = wordsOf(term).map(likeText);

  const holding = (match: (pattern: string) => SQL | undefined) =>
    sql.join(
      words.map((pattern) => sql`(case when ${match(pattern)} then 1 else 0 end)`),
      sql` + `,
    );

  return {
    matches: words.length ? and(among, or(...words.map(anywhere))) : sql`false`,
    rank: words.length
      ? [desc(holding(inTitle)), desc(holding(anywhere)), desc(kbArticles.publishedAt)]
      : [desc(kbArticles.publishedAt)],
  };
};

/** The category, or NOT_FOUND. */
export const categoryFor = async (tx: Tx, id: string) => {
  const [category] = await tx
    .select(categoryColumns)
    .from(kbCategories)
    .where(eq(kbCategories.id, id));

  if (!category) throw new ORPCError('NOT_FOUND', { message: 'No such category' });

  return category;
};
