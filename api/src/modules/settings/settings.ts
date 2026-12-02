import { z } from 'zod';
import { PERMISSIONS } from '#/permissions.ts';
import { reads } from '#/orpc.ts';

/** What the member may do on the settings pages: tags and ticket properties. */
const access = reads(PERMISSIONS.channelView)
  .route({
    summary: 'Check whether you may manage tags and ticket properties on the settings pages',
  })
  .output(z.object({ canManage: z.boolean() }))
  .handler(({ context: { member } }) => ({ canManage: member.can(PERMISSIONS.settingsManage) }));

export const settingsProcedures = { access };
