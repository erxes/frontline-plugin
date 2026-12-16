import { createHash } from 'node:crypto';
import { AssistantModelId, AssistantProvider } from '@erxes/core-contract';
import { ORPCError } from '@orpc/server';
import { asc, eq, getTableColumns, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { core } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { agentKnowledge, agents } from '#/db/agents.ts';
import type { Tx } from '#/db/client.ts';
import { integrations } from '#/db/inbox.ts';
import { reads, writes, writesWithCore } from '#/orpc.ts';
import { Knowledge, knowledgeOf } from './knowledge.ts';

/** The longest instructions core's engine takes, what the agent can look up included. */
export const INSTRUCTIONS_MAX = 12_000;

const {
  orgId: _orgId,
  carriedAt: _carriedAt,
  instructions: _instructions,
  ...listColumns
} = getTableColumns(agents);

/** An agent as pickers and the list show it: without what it is told. */
const ListedAgent = createSelectSchema(agents)
  .omit({ orgId: true, carriedAt: true, instructions: true })
  .extend({ integrationCount: z.number(), knowledgeCount: z.number() });

const Agent = createSelectSchema(agents)
  .omit({ orgId: true, carriedAt: true })
  .extend({ knowledge: z.array(Knowledge) });

const Fields = z.object({
  name: z.string().trim().min(1).max(100),
  instructions: z.string().trim().min(1).max(INSTRUCTIONS_MAX),
  provider: AssistantProvider.nullable(),
  model: AssistantModelId.nullable(),
  web: z.boolean(),
  portalId: z.string().max(100).nullable(),
});

/** The agent, or NOT_FOUND. */
export const agentFor = async (tx: Tx, id: string) => {
  const [agent] = await tx.select().from(agents).where(eq(agents.id, id));

  if (!agent) throw new ORPCError('NOT_FOUND', { message: 'No such agent' });

  return agent;
};

export const agentById = async (tx: Tx, id: string) => {
  const { orgId, carriedAt, ...agent } = await agentFor(tx, id);

  return { ...agent, knowledge: await knowledgeOf(tx, id) };
};

/** Hold the agent through assignment so web search and new attachments can't race the review. */
export const sourcesOf = async (tx: Tx, id: string) => {
  const [agent] = await tx
    .select({ name: agents.name, web: agents.web })
    .from(agents)
    .where(eq(agents.id, id))
    .for('update');

  if (!agent) throw new ORPCError('NOT_FOUND', { message: 'No such agent' });
  const sources = await knowledgeOf(tx, id);

  const reviewed = createHash('sha256')
    .update(JSON.stringify([id, agent, sources]))
    .digest('base64url');

  return { ...agent, sources: sources.map((source) => source.title), reviewed };
};

/**
 * Every agent, oldest first, with how many active integrations it answers and how much it may look up.
 * Whoever may pick one for an integration reads them.
 */
const list = reads([PERMISSIONS.channelView, PERMISSIONS.integrationView])
  .route({ summary: "List the organisation's customer agents, oldest first" })
  .input(z.object({}))
  .output(z.array(ListedAgent))
  .handler(({ context: { tx } }) =>
    tx
      .select({
        ...listColumns,
        integrationCount: sql<number>`(
          select count(*)::int from ${integrations} answered where answered.agent_id = ${agents}.id and answered.is_active
        )`,
        knowledgeCount: sql<number>`(
          select count(*)::int from ${agentKnowledge} known where known.agent_id = ${agents}.id
        )`,
      })
      .from(agents)
      .orderBy(asc(agents.createdAt), asc(agents.id)),
  );

const get = reads(PERMISSIONS.integrationView)
  .route({ summary: 'Get one customer agent with its instructions and what it may look up' })
  .input(z.object({ id: z.string() }))
  .output(Agent)
  .handler(({ input, context: { tx } }) => agentById(tx, input.id));

const create = writes(PERMISSIONS.integrationManage)
  .route({ summary: 'Make a customer agent; it answers once an integration picks it' })
  .input(Fields.partial().required({ name: true, instructions: true }))
  .output(Agent)
  .handler(async ({ input, context: { tx, member } }) => {
    const [created] = await tx
      .insert(agents)
      .values({ ...input, orgId: member.orgId, createdBy: member.userId })
      .returning({ id: agents.id });

    if (!created) throw new ORPCError('INTERNAL_SERVER_ERROR');

    return agentById(tx, created.id);
  });

const link = writesWithCore(
  PERMISSIONS.integrationManage,
  z.object({ coreAgentId: z.string().min(1) }),
  ({ orgId }, { coreAgentId }) => core.forOrg(orgId).agents.get({ id: coreAgentId }),
)
  .route({ summary: 'Use an AI employee to answer customers' })
  .output(Agent)
  .handler(async ({ context: { tx, member, fromCore } }) => {
    const [created] = await tx
      .insert(agents)
      .values({
        orgId: member.orgId,
        createdBy: member.userId,
        coreAgentId: fromCore.id,
        name: fromCore.name,
        instructions: '',
      })
      .onConflictDoNothing({ target: [agents.orgId, agents.coreAgentId] })
      .returning({ id: agents.id });

    if (!created)
      throw new ORPCError('CONFLICT', { message: 'This AI employee is already linked' });

    return agentById(tx, created.id);
  });

const update = writes(PERMISSIONS.integrationManage)
  .route({ summary: "Change a customer agent's name, instructions, model, web search or portal" })
  .input(Fields.partial().extend({ id: z.string() }))
  .output(Agent)
  .handler(async ({ input: { id, ...change }, context: { tx } }) => {
    if ((await agentFor(tx, id)).coreAgentId)
      throw new ORPCError('BAD_REQUEST', { message: 'Edit this AI employee in core' });
    await tx
      .update(agents)
      .set({ ...change, updatedAt: new Date() })
      .where(eq(agents.id, id));

    return agentById(tx, id);
  });

/** Deletes an agent; people answer the integrations it answered. */
const remove = writes(PERMISSIONS.integrationManage)
  .route({ summary: 'Delete a customer agent; people answer its integrations from then on' })
  .input(z.object({ id: z.string() }))
  .output(z.object({ id: z.string() }))
  .handler(async ({ input, context: { tx } }) => {
    await agentFor(tx, input.id);
    await tx.delete(agents).where(eq(agents.id, input.id));

    return { id: input.id };
  });

export const agentProcedures = { list, get, create, link, update, remove };
