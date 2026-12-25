import { createHash, randomUUID } from 'node:crypto';
import { CORE_API_PREFIX } from '@erxes/core-contract';
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from 'jose';
import { vi } from 'vite-plus/test';
import { config, PLUGIN } from '#/config.ts';

/** What core's tokens carry of the body they sign. */
const sha = (body: string) => createHash('sha256').update(body).digest('base64url');

/**
 * Stands in for core's signing key: core's JWKS address answers with a test key, and every
 * other fetch goes through. Returns signers of the tokens core would issue: a member's session,
 * the desktop app's access token, a portal's and its customer's, and a forwarded call, a transfer request, an agent's setup or
 * search, or a timeline access check over its body.
 */
export const fakeCoreSessions = async () => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const key = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'ES256', use: 'sig' };
  const jwks = `${config.coreUrl.replace(/\/+$/, '')}${CORE_API_PREFIX}/.well-known/jwks.json`;
  const passThrough = globalThis.fetch;

  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();

    return url === jwks ? Response.json({ keys: [key] }) : passThrough(input, init);
  });

  const sign = (typ: string, claims: JWTPayload, subject: string, audience: string = PLUGIN) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'ES256', kid: 'test', typ })
      .setIssuer('erxes-core')
      .setAudience(audience)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

  return {
    sign,
    /** A plugin session token, as erxes-ui's `pluginFetch` sends. */
    session: (orgId: string, userId: string, permissions: string[]) =>
      sign(
        'erxes-plugin-session+jwt',
        {
          org: orgId,
          role: 'member',
          permissions,
          tier: 'pro',
          access: 'full',
          saas: false,
          bundles: [],
        },
        userId,
      ),
    /** An access token from "Sign in with erxes", as the desktop app sends: it names no plan. */
    access: (orgId: string, userId: string, permissions: string[]) =>
      sign(
        'at+jwt',
        {
          org: orgId,
          role: 'member',
          permissions,
          scope: 'openid offline_access',
          client_id: PLUGIN,
        },
        userId,
      ),
    /** A portal's token, as its app gets for a publishable key (from `origin`, in a browser). */
    portal: (orgId: string, portalId: string, origin?: string) =>
      sign(
        'portal+jwt',
        { org: orgId, kid: 'key', knd: 'publishable', ori: origin },
        portalId,
        'erxes-portal',
      ),
    /** The token of a customer signed in to a portal. */
    customer: (orgId: string, portalId: string, customerId: string) =>
      sign('customer+jwt', { org: orgId, pid: portalId, sid: 's' }, customerId, 'erxes-customer'),
    /** The token core adds to a signed-out call it forwards, over the call's body. */
    publicCall: async (orgId: string, body = '') =>
      sign('erxes-core-public+jwt', { org: orgId, public: 'test', sha: sha(body) }, 'public:test'),
    /** Core's transfer request, signed over its body. */
    transfer: (body: string, { requestId, orgId }: { requestId: string; orgId: string }) =>
      sign('erxes-core-transfer+jwt', { org: orgId, transfer: requestId, sha: sha(body) }, 'core'),
    /** Core's question to one of the plugin's agents, signed over its body. */
    agent: (body: string, orgId: string) =>
      sign('erxes-core-agent+jwt', { org: orgId, agent: randomUUID(), sha: sha(body) }, 'core'),
    /** Core's question whether a member sees a record, signed over its body. */
    timelineAccess: (body: string, orgId: string) =>
      sign('erxes-core-access+jwt', { org: orgId, access: randomUUID(), sha: sha(body) }, 'core'),
  };
};
