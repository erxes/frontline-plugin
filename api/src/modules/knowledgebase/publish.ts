import { and, eq, lte, sql } from 'drizzle-orm';
import { withOrg } from '#/db/client.ts';
import { kbArticles } from '#/db/schema.ts';

/**
 * Publishes the organisation's scheduled articles whose time has come, as of that time. Core runs
 * it every minute as the `knowledgebase.publish` job.
 */
export const publishScheduled = (organizationId: string) =>
  withOrg(organizationId, async (tx) => {
    const published = await tx
      .update(kbArticles)
      .set({ status: 'publish', publishedAt: sql`${kbArticles.scheduledAt}`, scheduledAt: null })
      .where(and(eq(kbArticles.status, 'scheduled'), lte(kbArticles.scheduledAt, sql`now()`)))
      .returning({ id: kbArticles.id });

    return { published: published.length };
  });
