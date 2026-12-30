import { ORPCError } from '@orpc/server';
import { and, asc, eq, exists, ne } from 'drizzle-orm';
import type { Tx } from '#/db/client.ts';
import { integrations } from '#/db/inbox.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { pipelines, pipelineStatuses } from '#/db/tickets.ts';

/** Joins a pipeline to the mailbox that feeds it: an active integration of its own channel. */
export const feeds = and(
  eq(integrations.id, pipelines.mailIntegrationId),
  eq(integrations.channelId, pipelines.channelId),
  eq(integrations.isActive, true),
);

/**
 * The pipeline the mail of `accountId` opens tickets in, if one does. One left without statuses
 * takes none, so its mail stays in the inbox alone.
 */
export const pipelineOfMailbox = async (tx: Tx, accountId: string) => {
  const [pipeline] = await tx
    .select({
      id: pipelines.id,
      channelId: pipelines.channelId,
      createdBy: pipelines.createdBy,
      approvePublic: pipelines.approvePublic,
      mailStatusId: pipelines.mailStatusId,
    })
    .from(pipelines)
    .innerJoin(integrations, feeds)
    .where(
      and(
        eq(integrations.accountId, accountId),
        exists(
          tx
            .select({ id: pipelineStatuses.id })
            .from(pipelineStatuses)
            .where(eq(pipelineStatuses.pipelineId, pipelines.id)),
        ),
      ),
    )
    .orderBy(asc(pipelines.createdAt), asc(pipelines.id))
    .limit(1);

  return pipeline;
};

/**
 * Refuses a mailbox the pipeline can't take: one that isn't an active mail integration of its
 * channel, or that feeds another pipeline, since a mail opens one ticket. Holds the account, so
 * two pipelines can't take it at once. The status its tickets start in must be the pipeline's.
 */
export const assertMailbox = async (
  tx: Tx,
  pipeline: { id: string; channelId: string },
  {
    mailIntegrationId,
    mailStatusId,
  }: { mailIntegrationId?: string | null; mailStatusId?: string | null },
) => {
  if (mailStatusId) {
    const [status] = await tx
      .select({ id: pipelineStatuses.id })
      .from(pipelineStatuses)
      .where(
        and(eq(pipelineStatuses.id, mailStatusId), eq(pipelineStatuses.pipelineId, pipeline.id)),
      );

    if (!status) throw new ORPCError('BAD_REQUEST', { message: 'Pick a status of this pipeline' });
  }

  if (!mailIntegrationId) return;

  const [mailbox] = await tx
    .select({ accountId: integrationAccounts.id })
    .from(integrations)
    .innerJoin(
      integrationAccounts,
      and(connectedAccount, eq(integrationAccounts.id, integrations.accountId)),
    )
    .where(
      and(
        eq(integrations.id, mailIntegrationId),
        eq(integrations.channelId, pipeline.channelId),
        eq(integrations.kind, 'mail'),
        eq(integrations.isActive, true),
      ),
    )
    .for('update', { of: integrationAccounts });

  if (!mailbox)
    throw new ORPCError('BAD_REQUEST', {
      message: "Pick an active mailbox of the pipeline's channel",
    });

  const [taken] = await tx
    .select({ id: pipelines.id })
    .from(pipelines)
    .innerJoin(integrations, feeds)
    .where(and(eq(integrations.accountId, mailbox.accountId), ne(pipelines.id, pipeline.id)))
    .limit(1);

  if (taken)
    throw new ORPCError('CONFLICT', {
      message: 'This mailbox already opens tickets in another pipeline',
    });
};
