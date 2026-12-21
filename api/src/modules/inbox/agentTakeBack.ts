import { and, eq, isNotNull, lte, ne, sql } from 'drizzle-orm';
import { withOrg } from '#/db/client.ts';
import { conversations, integrations } from '#/db/inbox.ts';
import { holdConnection } from './shownIn.ts';
import { handBack } from './handBack.ts';
import { agentWorksAt, onAutopilot } from './rollout.ts';

/** How many conversations one run gives back at most; the rest go on the next run. */
const BATCH = 100;

/**
 * Gives the agent on autopilot, in its hours, back each conversation a person has whose customer
 * has waited longer than its integration's `agentTakeBackMinutes`, and has the agent answer what they wrote. A resolved
 * conversation keeps nobody waiting, so none of those.
 */
export const takeBackWaiting = async (orgId: string) => {
  const answer = await withOrg(orgId, async (tx) => {
    const due = await tx
      .select({
        id: conversations.id,
        customerId: conversations.customerId,
        operator: conversations.operator,
        schedule: integrations.agentSchedule,
      })
      .from(conversations)
      .innerJoin(integrations, eq(integrations.id, conversations.integrationId))
      .where(
        and(
          eq(conversations.operator, 'person'),
          ne(conversations.status, 'resolved'),
          holdConnection,
          onAutopilot,
          isNotNull(integrations.agentTakeBackMinutes),
          lte(
            conversations.waitingSince,
            sql`now() - make_interval(mins => ${integrations.agentTakeBackMinutes})`,
          ),
        ),
      )
      .limit(BATCH)
      .for('update', { of: conversations, skipLocked: true });

    // Outside its hours the agent would hand it straight back to people.
    return handBack(
      tx,
      orgId,
      due.filter((row) => agentWorksAt(row.schedule)),
    );
  });

  await answer();
};
