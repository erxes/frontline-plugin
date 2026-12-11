import { ORPCError } from '@orpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { PLUGIN } from '#/config.ts';
import { core } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { pipelines } from '#/db/tickets.ts';
import { readsWithCore, writesWithCore } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { pipelineFor } from './pipelines.ts';

/** Core's refusal until an owner approves the manifest's `portals:write`, in words that say so. */
const unapproved = (error: unknown): never => {
  if (error instanceof ORPCError && error.code === 'SCOPE_REQUIRED')
    throw new ORPCError('FORBIDDEN', {
      message: 'An owner must approve Frontline’s portal access in Settings › Plugins first',
    });

  throw error;
};

/** The organisation's portals in core, which its customers sign in to from websites and apps. */
const portalsOf = async (orgId: string) =>
  (await core.forOrg(orgId).portals.list().catch(unapproved)).data;

const Portal = z.object({
  id: z.string(),
  name: z.string(),
  /** Whether its customers file tickets in the pipeline. */
  takesTickets: z.boolean(),
});

const portals = readsWithCore(PERMISSIONS.channelView, z.object({ id: z.string() }), (member) =>
  portalsOf(member.orgId),
)
  .route({
    summary:
      "List your customer portals, and whether each one's customers file tickets in a pipeline",
  })
  .output(z.array(Portal))
  .handler(async ({ input, context: { tx, member, fromCore } }) => {
    const { portalIds } = await pipelineFor(tx, member, input.id, { change: false });

    return fromCore.map(({ id, name }) => ({ id, name, takesTickets: portalIds.includes(id) }));
  });

/**
 * Lets a portal's customers file tickets in the pipeline, or stops it. The first pipeline on a
 * portal attaches frontline to it, which core asks of a plugin that serves a portal.
 */
const setPortal = writesWithCore(
  PERMISSIONS.channelView,
  z.object({ id: z.string(), portalId: z.string().max(100), takesTickets: z.boolean() }),
  async (member, { id, portalId, takesTickets }) => {
    await withOrg(member.orgId, (tx) => pipelineFor(tx, member, id, { change: true }));

    if (!takesTickets) return;

    const portal = (await portalsOf(member.orgId)).find((one) => one.id === portalId);

    if (!portal) throw new ORPCError('NOT_FOUND', { message: 'No such portal' });

    if (!portal.plugins.includes(PLUGIN))
      await core.forOrg(member.orgId).portals.attach({ id: portalId, recordId: portalId });
  },
)
  .route({ summary: "Let a portal's signed-in customers file tickets in a pipeline, or stop it" })
  .output(z.object({ portalIds: z.array(z.string()) }))
  .handler(async ({ input: { id, portalId, takesTickets }, context: { tx, member } }) => {
    const pipeline = await pipelineFor(tx, member, id, { change: true });
    const others = pipeline.portalIds.filter((other) => other !== portalId);
    const portalIds = takesTickets ? [...others, portalId] : others;

    await tx.update(pipelines).set({ portalIds }).where(eq(pipelines.id, id));

    return { portalIds };
  });

export const portalProcedures = { portals, setPortal };
