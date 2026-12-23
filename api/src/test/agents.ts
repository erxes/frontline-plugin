import { sql } from 'drizzle-orm';
import { withOrg } from '#/db/client.ts';
import type { clientAs } from './member.ts';

/** A customer agent `owner` makes, which answers the integration `id`. */
export const answeredBy = async (owner: ReturnType<typeof clientAs>, id: string) => {
  const agent = await owner.agents.create({ name: 'Shop assistant', instructions: 'Be short.' });

  const { reviewed } = await owner.integrations.reviewAgent({ id, agentId: agent.id });
  await owner.integrations.setAgent({ id, agentId: agent.id, reviewed });

  return agent.id;
};

/**
 * Points the integration `id` at core's agent `agentId`, as rows were before agents were
 * frontline's: the migration adds the key to `frontline_agents` without checking them.
 */
export const answeredByCore = (orgId: string, id: string, agentId: string) =>
  withOrg(orgId, async (tx) => {
    const key = sql`alter table frontline_integrations`;
    const name = sql.identifier('frontline_integrations_agent_fkey');

    await tx.execute(sql`${key} drop constraint ${name}`);
    await tx.execute(sql`update frontline_integrations set agent_id = ${agentId} where id = ${id}`);
    await tx.execute(sql`${key} add constraint ${name}
      foreign key (agent_id) references frontline_agents (id) on delete set null not valid`);
  });
