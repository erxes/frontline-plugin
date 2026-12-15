import type { PluginMember } from '@erxes/plugin-sdk';
import { createRouterClient } from '@orpc/server';
import { PERMISSIONS } from '#/permissions.ts';
import { router } from '#/router.ts';

/** A signed-in member of `orgId` with core's `role`, as server.ts hands it to procedures. */
export const memberOf = (
  orgId: string,
  permissions: string[] = Object.values(PERMISSIONS),
  userId = `user-${orgId}`,
  role = 'member',
) =>
  ({
    userId,
    orgId,
    role,
    permissions,
    can: (action) => permissions.includes(action),
    tier: 'pro',
    access: 'full',
    saas: false,
    bundles: [],
    canChange: () => true,
  }) satisfies PluginMember;

/** The typed client the UI uses, served in-process as that member. */
export const clientAs = (orgId: string, permissions?: string[], userId?: string, role?: string) =>
  createRouterClient(router, { context: { member: memberOf(orgId, permissions, userId, role) } });
