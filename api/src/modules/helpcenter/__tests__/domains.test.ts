import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type * as ConfigModule from '#/config.ts';
import { publishedSite } from './published.ts';

const cf = vi.hoisted(() => ({
  /** Where every domain's CNAME points. */
  target: '',
  /** The custom hostnames Cloudflare holds, by id. */
  hostnames: new Map<string, Record<string, unknown>>(),
}));

type Body = Record<string, unknown>;

const customHostnames = vi.hoisted(() => ({
  create: vi.fn<(params: Body) => Promise<Body>>(async ({ zone_id: _zone, ...body }) => {
    const id = `cf-${cf.hostnames.size + 1}`;
    const found = { ...body, id, status: 'active', ssl: { status: 'active' } };

    cf.hostnames.set(id, found);

    return found;
  }),
  get: vi.fn<(id: string) => Promise<Body | undefined>>(async (id) => cf.hostnames.get(id)),
  edit: vi.fn<(id: string, params: Body) => Promise<Body>>(
    async (id, { zone_id: _zone, ...body }) => {
      const found = { ...cf.hostnames.get(id), ...body };

      cf.hostnames.set(id, found);

      return found;
    },
  ),
  list: vi.fn<() => Promise<{ result: Body[] }>>(async () => ({ result: [] })),
  delete: vi.fn<() => Promise<Body>>(async () => ({})),
}));

// The Cloudflare SDK, holding hostnames in memory.
vi.mock('cloudflare', () => {
  class APIError extends Error {
    errors: { code: number }[] = [];
  }

  class NotFoundError extends APIError {}

  return {
    default: class {
      customHostnames = customHostnames;
    },
    APIError,
    NotFoundError,
  };
});

// Cloudflare on, sending domains to a custom origin.
vi.mock('#/config.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof ConfigModule>();
  const { config } = actual;

  return {
    ...actual,
    config: {
      ...config,
      helpCenterCnameSuffix: 'cname.erxes.test',
      cloudflare: {
        apiToken: 'token',
        zoneId: 'zone',
        customOrigin: 'stack-origin.erxes.test',
      },
    },
  };
});

// Every domain CNAMEs to the help center it is connected to.
vi.mock('node:dns', () => ({
  promises: {
    resolveCname: async () => [cf.target],
    resolveTxt: async () => [],
  },
}));

describe('help center domains on a custom origin', () => {
  beforeEach(() => {
    cf.hostnames.clear();
    vi.clearAllMocks();
  });

  it('registers a domain with the custom origin, so the zone fallback origin never serves it', async () => {
    const { owner, center } = await publishedSite('org-hcd-a');

    // The CNAME target has its own suffix; the site keeps HELPCENTER_DOMAIN_SUFFIX.
    expect(center.cnameTarget).toBe(`${center.publicKey}.cname.erxes.test`);

    cf.target = center.cnameTarget;

    await expect(
      owner.helpCenters.domain.save({ id: center.id, hostname: 'help.acme.test' }),
    ).resolves.toMatchObject({ hostname: 'help.acme.test', domainStatus: 'active' });

    expect(customHostnames.create).toHaveBeenCalledWith(
      expect.objectContaining({
        hostname: 'help.acme.test',
        custom_origin_server: 'stack-origin.erxes.test',
      }),
    );
  });

  it('moves a domain registered without the custom origin onto it when checked', async () => {
    const { owner, center } = await publishedSite('org-hcd-b');

    cf.target = center.cnameTarget;

    await owner.helpCenters.domain.save({ id: center.id, hostname: 'help.globex.test' });

    // As Cloudflare holds a hostname registered before the custom origin was set.
    const { custom_origin_server: _origin, ...before } = cf.hostnames.get('cf-1') ?? {};

    cf.hostnames.set('cf-1', before);

    await owner.helpCenters.domain.refresh({ id: center.id });

    expect(customHostnames.edit).toHaveBeenCalledWith('cf-1', {
      zone_id: 'zone',
      custom_origin_server: 'stack-origin.erxes.test',
    });
    expect(cf.hostnames.get('cf-1')).toMatchObject({
      custom_origin_server: 'stack-origin.erxes.test',
    });

    // On it already: the next check changes nothing on Cloudflare.
    await owner.helpCenters.domain.refresh({ id: center.id });

    expect(customHostnames.edit).toHaveBeenCalledTimes(1);
  });
});
