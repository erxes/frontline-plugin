import { and, count, desc, eq, getTableColumns, min, type SQL, sql } from 'drizzle-orm';
import { createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import { agents } from '#/db/agents.ts';
import { agentSessions } from '#/db/agentSessions.ts';
import { conversations, integrations } from '#/db/inbox.ts';
import { channels } from '#/db/schema.ts';
import { reads } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { AGENT_QUIET } from '../inbox/agentSessions.ts';
import { conversationKind } from '../inbox/kinds.ts';
import { visibleIntegrations } from '../inbox/shownIn.ts';
import { orderOf, PageInput, PageOutput } from '../paging.ts';
import { Count, countWhere, RangeInput, within } from './shared.ts';

/**
 * How a session ended: `finished` with no person in it, `person` when one stepped in, or
 * `ongoing`, still inside the quiet time or with a customer nobody answered.
 */
const AGENT_OUTCOMES = ['finished', 'person', 'ongoing'] as const;

/**
 * No person stepped in, and a member resolved it or the agent had the last word and `AGENT_QUIET`
 * passed. A customer who writes after that starts a session of their own.
 */
const outcome = sql<(typeof AGENT_OUTCOMES)[number]>`case
  when ${agentSessions.personAt} is not null then 'person'
  when ${agentSessions.resolvedAt} is not null then 'finished'
  when ${agentSessions.lastAnsweredAt} <= now() - ${AGENT_QUIET}
    and (${conversations.waitingSince} is null
      or ${conversations.waitingSince} > ${agentSessions.lastAnsweredAt} + ${AGENT_QUIET})
    then 'finished'
  else 'ongoing' end`;

const isOutcome = (value: (typeof AGENT_OUTCOMES)[number]): SQL => sql`${outcome} = ${value}`;

const Outcomes = z.object({ taken: Count, finished: Count, person: Count, ongoing: Count });

const AgentReport = Outcomes.extend({
  /** Each agent's sessions, the busiest first; `name` null once the agent is deleted. */
  agents: z.array(Outcomes.extend({ agentId: z.string(), name: z.string().nullable() })),
  /** When the organisation's first session on record began, or null before any. */
  countedSince: z.date().nullable(),
});

/**
 * What the customer agents did in the channels the member sees: the sessions that began in the
 * period, by how each ended, in all and by agent.
 */
export const agentReport = reads(PERMISSIONS.inboxView)
  .route({
    summary:
      'Report how many conversations AI agents took from/to (ISO date-times), and how many they finished with no person involved, by agent',
  })
  .input(RangeInput)
  .output(AgentReport)
  .handler(async ({ input: range, context: { tx, member } }) => {
    const byAgent = await tx
      .select({
        agentId: agentSessions.agentId,
        name: agents.name,
        taken: count(),
        finished: countWhere(isOutcome('finished')),
        person: countWhere(isOutcome('person')),
        ongoing: countWhere(isOutcome('ongoing')),
      })
      .from(agentSessions)
      .innerJoin(conversations, eq(conversations.id, agentSessions.conversationId))
      .innerJoin(visibleIntegrations(member), eq(integrations.id, conversations.integrationId))
      .leftJoin(agents, eq(agents.id, agentSessions.agentId))
      .where(within(agentSessions.createdAt, range))
      .groupBy(agentSessions.agentId, agents.name)
      .orderBy(desc(count()), agentSessions.agentId);

    const [first] = await tx.select({ at: min(agentSessions.createdAt) }).from(agentSessions);

    const total = (key: keyof z.infer<typeof Outcomes>) =>
      byAgent.reduce((sum, row) => sum + row[key], 0);

    return {
      taken: total('taken'),
      finished: total('finished'),
      person: total('person'),
      ongoing: total('ongoing'),
      agents: byAgent,
      countedSince: first?.at ?? null,
    };
  });

const { orgId: _orgId, ...sessionColumns } = getTableColumns(agentSessions);

/** The sessions `agentReport` counts over the same period, newest first. */
export const agentSessionList = reads(PERMISSIONS.inboxView)
  .route({
    summary:
      'List the conversations AI agents took from/to (ISO date-times), newest first, by agent and by how each ended',
  })
  .input(
    RangeInput.and(
      z.object({
        ...PageInput,
        agentId: z.string().min(1).optional(),
        outcome: z.enum(AGENT_OUTCOMES).optional(),
      }),
    ),
  )
  .output(
    z.object({
      sessions: z.array(
        createSelectSchema(agentSessions)
          .omit({ orgId: true })
          .extend({
            outcome: z.enum(AGENT_OUTCOMES),
            agentName: z.string().nullable(),
            customerId: z.string(),
            /** The conversation's last message. */
            content: z.string(),
            channelName: z.string(),
            kind: z.string(),
          }),
      ),
      nextCursor: PageOutput.nextCursor,
    }),
  )
  .handler(async ({ input, context: { tx, member } }) => {
    const order = orderOf(agentSessions);

    const rows = await tx
      .select({
        ...sessionColumns,
        outcome,
        agentName: agents.name,
        customerId: conversations.customerId,
        content: conversations.content,
        channelName: channels.name,
        kind: conversationKind,
      })
      .from(agentSessions)
      .innerJoin(conversations, eq(conversations.id, agentSessions.conversationId))
      .innerJoin(visibleIntegrations(member), eq(integrations.id, conversations.integrationId))
      .innerJoin(channels, eq(channels.id, conversations.channelId))
      .leftJoin(agents, eq(agents.id, agentSessions.agentId))
      .where(
        and(
          within(agentSessions.createdAt, input),
          input.agentId ? eq(agentSessions.agentId, input.agentId) : undefined,
          input.outcome ? isOutcome(input.outcome) : undefined,
          order.after(input.cursor),
        ),
      )
      .orderBy(...order.orderBy)
      .limit(input.limit + 1);

    const { items, nextCursor } = await order.page(tx, rows, input.limit);

    return { sessions: items, nextCursor };
  });
