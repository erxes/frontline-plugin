import { z } from 'zod';
import { config as settings } from '#/config.ts';
import type { CALL_STATUSES } from '#/db/calls.ts';
import { reachableOnly } from '#/modules/outbound.ts';
import type { AccountRow } from '../../provider.ts';
import { providerApi } from '../../providerApi.ts';
import { callpro } from './call.ts';
import { recordStatus } from './record.ts';

type CallStatus = (typeof CALL_STATUSES)[number];

/** What CallPro posts on each change of a call. */
const CallProEvent = z.object({
  callID: z.coerce.string().min(1),
  numberFrom: z.coerce.string().min(1),
  numberTo: z.coerce.string(),
  /** CallPro's disposition: `ANSWERED`, `NO ANSWER`, `BUSY`. */
  disp: z.string(),
  /** The number of the line's operator on the call. */
  owner: z.coerce.string().trim().optional(),
});

/** How a CallPro disposition ends a call; any other leaves it ringing. */
const CALLPRO_STATUS: Record<string, CallStatus | undefined> = {
  ANSWERED: 'answered',
  'NO ANSWER': 'missed',
  BUSY: 'busy',
  FAILED: 'failed',
};

/**
 * Takes one of CallPro's posts: the call opens on the first, its disposition settles it, the
 * member behind the line's operator (`owner`) takes it, and an answered call's recording is copied
 * when the line keeps them.
 */
export const onCallPro = async (row: AccountRow, body: unknown) => {
  const event = CallProEvent.parse(body);
  const { config } = callpro.open(row).account;

  await recordStatus(
    row,
    {
      callKey: event.callID,
      direction: 'incoming',
      customerPhone: event.numberFrom,
      number: config.phone || event.numberTo,
      queue: null,
      startedAt: new Date(),
    },
    {
      status: CALLPRO_STATUS[event.disp.toUpperCase()],
      extension: event.owner || undefined,
      records: config.recordUrl !== '',
    },
  );
};

const callProApi = providerApi({ name: 'CallPro', dispatcher: reachableOnly });

/**
 * A call's recording from CallPro: `recordUrl` with the call's id, as the old integration asked
 * for it. Never from the API's own network.
 */
export const downloadCallProRecording = async (recordUrl: string, callKey: string) => {
  const url = new URL(recordUrl);

  url.searchParams.set('id', callKey);

  // The bytes come after the headers, so the whole download has a limit of its own.
  const response = await callProApi.get(url, { timeout: 4 * settings.outboundMs });

  return {
    name: `${callKey}.mp3`,
    contentType: response.headers.get('content-type') ?? 'audio/mpeg',
    bytes: new Uint8Array(await response.arrayBuffer()),
  };
};
