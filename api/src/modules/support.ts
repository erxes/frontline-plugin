import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';

/**
 * Refuses erxes support on a visit (SaaS): core signs them in as an owner, so they read what an
 * owner reads and leave notes, but only the team writes to its customers. `postMessage` asks for
 * every message; what reaches a customer another way asks for itself, before anything goes out.
 */
export const refuseSupport = (author: Pick<PluginMember, 'support'>) => {
  if (author.support)
    throw new ORPCError('FORBIDDEN', { message: "erxes support can't write to customers" });
};
