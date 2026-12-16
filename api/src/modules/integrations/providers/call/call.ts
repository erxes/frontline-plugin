import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { config as settings } from '#/config.ts';
import { isBlockedIp } from '#/modules/outbound.ts';
import { webhookKeyOf } from '../../store.ts';
import { withOrg } from '#/db/client.ts';
import { defineProvider, type OpenAccount } from '../../provider.ts';
import { checkPbx } from './pbx.ts';
import { followedQueues, routeCalls, unrouteCalls } from './relay.ts';

export const Host = z
  .string()
  .trim()
  .regex(/^[a-z0-9.-]+(:\d{1,5})?$/i, 'A host name, with a port if not 443')
  .refine((host) => !isBlockedIp(host.replace(/:\d+$/, '')), 'A public address, not a private one');

export const TimeZone = z
  .string()
  .refine((zone) => zone === 'UTC' || Intl.supportedValuesOf('timeZone').includes(zone), {
    message: 'An IANA time zone, such as Asia/Ulaanbaatar',
  });

export const Phone = z.string().trim().min(3).max(30);

export const RecordUrl = z
  .union([
    z.literal(''),
    z
      .url({ protocol: /^https?$/, message: 'A web address, such as https://…' })
      .refine((url) => !isBlockedIp(new URL(url).hostname), 'A public address, not a private one'),
  ])
  .default('');

/**
 * The text a line sends a caller nobody reached, at most once a day (`calls/missedTexts.ts`);
 * empty, it sends none.
 */
export const MissedText = z.string().trim().max(300).default('');

/** A Grandstream UCM's settings, without secrets. */
const PbxConfig = z.object({
  /** Its HTTPS API: `pbx.example.com` or `pbx.example.com:8089`. */
  host: Host,
  /** The organisation's number on it. */
  phone: Phone,
  /**
   * The trunk calls come in through and the one they go out on, as the PBX names them: a live
   * event through one of them says its direction. Empty, the event's own type does.
   */
  srcTrunk: z.string().default(''),
  dstTrunk: z.string().default(''),
  /** Its clock's IANA zone: CDR times are wall-clock times there. */
  timeZone: TimeZone,
  missedText: MissedText,
});

const PbxSecret = z.object({
  /** Signs what pbx-relay, or a bridge run by hand, posts: `x-erxes-signature`. */
  webhookSecret: z.string().min(1),
});

/**
 * The API user every PBX is signed in to, from `CALL_API_USER` and `CALL_API_PASSWORD`, as the
 * old plugin read it; refused while they are unset.
 */
export const callApi = () => {
  if (!settings.callApi)
    throw new ORPCError('BAD_REQUEST', {
      message: 'Set CALL_API_USER and CALL_API_PASSWORD in the API environment to connect a PBX',
    });

  return settings.callApi;
};

/** The PBX an account's calls go through, signed in as the install's API user. */
export const pbxOf = ({
  row,
  config,
}: Pick<OpenAccount<z.infer<typeof PbxConfig>, z.infer<typeof PbxSecret>>, 'row' | 'config'>) => ({
  orgId: row.orgId,
  host: config.host,
  ...callApi(),
});

const checkRoute = async ({ row }: Pick<OpenAccount<unknown, unknown>, 'row'>) =>
  (await withOrg(row.orgId, (tx) => webhookKeyOf(tx, row)))
    ? null
    : 'Reconnect this line to issue a webhook address.';

const noReplies = () =>
  Promise.reject(new ORPCError('BAD_REQUEST', { message: 'A phone call takes no written reply' }));

/**
 * A Grandstream UCM: frontline reads its calls, queues, agents and recordings. With pbx-relay,
 * repair routes its trunks and queues here again, and removing it removes its route.
 */
export const call = defineProvider({
  name: 'call',
  Config: PbxConfig,
  Secret: PbxSecret,
  check: async (account) => (await checkRoute(account)) ?? checkPbx(pbxOf(account)),
  send: noReplies,
  disconnect: (_tx, row) => unrouteCalls(row.id),
  repair: async ({ row, config, secret }, webhookKey) => {
    const queues = await withOrg(row.orgId, (tx) => followedQueues(tx, row.id));

    await routeCalls({ id: row.id, ...config, ...secret }, queues, webhookKey);
  },
});

/**
 * A CallPro line: CallPro posts each call's state to the line's webhook address. `recordUrl` is
 * where CallPro serves its recordings, a call's at `id=<call id>`; empty, it keeps none.
 */
export const callpro = defineProvider({
  name: 'callpro',
  Config: z.object({ phone: Phone, recordUrl: RecordUrl, missedText: MissedText }),
  Secret: z.object({}),
  // CallPro has no API to ask: the line works while its address takes posts.
  check: checkRoute,
  send: noReplies,
});
