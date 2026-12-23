import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { PERMISSIONS } from '#/permissions.ts';
import { corePortals } from '#/test/coreUnits.ts';
import { clientAs } from '#/test/member.ts';
import { servePortal } from '#/test/portal.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('#/test/coreUnits.ts')).unitsStandIn(await importOriginal()),
);

const { cityOf } = servePortal();

beforeEach(() => {
  corePortals.all = [
    { id: 'app', name: 'City app' },
    { id: 'shop', name: 'Shop' },
  ];
});

afterEach(() => {
  corePortals.attached = [];
  corePortals.approved = true;
});

describe('the portals a pipeline takes tickets from', () => {
  it('lets a channel admin pick them', async () => {
    const orgId = 'org-pt-settings';
    const { owner, channel, id, as } = await cityOf(orgId);
    const ann = await as('ann');

    await owner.channels.addMembers({ id: channel.id, userIds: ['teammate'] });

    const member = clientAs(orgId, [PERMISSIONS.channelView], 'teammate');
    const outsider = clientAs(orgId, [PERMISSIONS.channelView], 'outsider');
    const shop = { id, portalId: 'shop', takesTickets: true };

    expect(corePortals.attached).toEqual(['app']);
    expect(await member.pipelines.portals({ id })).toEqual([
      { id: 'app', name: 'City app', takesTickets: true },
      { id: 'shop', name: 'Shop', takesTickets: false },
    ]);
    await expect(outsider.pipelines.portals({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // A refused member attaches nothing in core either.
    await expect(member.pipelines.setPortal(shop)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(corePortals.attached).toEqual(['app']);
    await expect(owner.pipelines.setPortal({ ...shop, portalId: 'made-up' })).rejects.toMatchObject(
      { code: 'NOT_FOUND' },
    );

    // Turned off, its customers file and see nothing there.
    await ann.file({ pipelineId: id, name: 'Light' });
    await owner.pipelines.setPortal({ id, portalId: 'app', takesTickets: false });
    expect((await ann.file({ pipelineId: id, name: 'Light' })).status).toBe(400);
    expect((await ann.get('/me/tickets')).body).toMatchObject({ tickets: [] });

    // Until an owner approves the scope, it says what to do.
    corePortals.approved = false;
    await expect(owner.pipelines.portals({ id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'An owner must approve Frontline’s portal access in Settings › Plugins first',
    });
  });
});
