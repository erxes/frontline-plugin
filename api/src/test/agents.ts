import type { clientAs } from './member.ts';

/** A customer agent `owner` makes, which answers the integration `id`. */
export const answeredBy = async (owner: ReturnType<typeof clientAs>, id: string) => {
  const agent = await owner.agents.create({ name: 'Shop assistant', instructions: 'Be short.' });

  const { reviewed } = await owner.integrations.reviewAgent({ id, agentId: agent.id });
  await owner.integrations.setAgent({ id, agentId: agent.id, reviewed });

  return agent.id;
};
