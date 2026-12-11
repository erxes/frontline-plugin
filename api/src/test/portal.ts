import { beforeAll } from 'vite-plus/test';
import { z } from 'zod';
import { serve } from './http.ts';
import { clientAs } from './member.ts';
import { fakeCoreSessions } from './session.ts';

/** The API as apps call it, and `cityOf`, a pipeline customers file in. */
export const servePortal = () => {
  const api = serve('');

  let tokens: Awaited<ReturnType<typeof fakeCoreSessions>>;

  beforeAll(async () => {
    tokens = await fakeCoreSessions();
  });

  /** A pipeline that takes tickets from the portal `app`, and how its customers call the API. */
  const cityOf = async (orgId: string) => {
    const owner = clientAs(orgId);
    const channel = await owner.channels.create({ name: 'City', memberIds: [] });
    const { id } = await owner.pipelines.create({ channelId: channel.id, name: 'Requests' });

    await owner.pipelines.setPortal({ id, portalId: 'app', takesTickets: true });

    /** The portal's app, with `customerId` signed in, or nobody. */
    const as = async (customerId?: string, portalId = 'app') => {
      const headers = {
        'x-portal-token': await tokens.portal(orgId, portalId),
        ...(customerId && {
          authorization: `Bearer ${await tokens.customer(orgId, portalId, customerId)}`,
        }),
      };

      const call = async (
        path: string,
        init: { method?: string; body?: string; headers?: Record<string, string> } = {},
      ) => {
        const response = await fetch(api.url(`/portal/v1${path}`), {
          ...init,
          headers: { ...headers, 'content-type': 'application/json', ...init.headers },
        });

        const body: unknown = await response.json();

        return { status: response.status, body };
      };

      return {
        get: (path: string) => call(path),
        comment: (ticketId: string, body: string) =>
          call('/me/comments', { method: 'POST', body: JSON.stringify({ ticketId, body }) }),
        uncomment: (commentId: string) => call(`/me/comments/${commentId}`, { method: 'DELETE' }),
        file: (body: Record<string, unknown>) =>
          call('/me/tickets', { method: 'POST', body: JSON.stringify(body) }),
        upload: async (name: string) => {
          const { status, body } = await call('/me/files', {
            method: 'POST',
            body: 'png',
            headers: { 'content-type': 'image/png', 'x-file-name': encodeURIComponent(name) },
          });

          return {
            status,
            receipt: z.object({ receipt: z.string() }).safeParse(body).data?.receipt,
          };
        },
      };
    };

    return { owner, channel, id, as };
  };

  /** A portal's and a signed-in customer's tokens, as core issues them. */
  const issued = () => tokens;

  return { api, cityOf, issued };
};
