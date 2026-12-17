import { TZDate } from '@date-fns/tz';
import { z } from 'zod';
import type { CALL_STATUSES } from '#/db/calls.ts';

/** A number the UCM may send as text. */
const count = z.coerce.number().default(0);

/**
 * The parts of a UCM call detail record (CDR) frontline reads. The UCM sends one per leg of a
 * call: the queue's, each ringing extension's, a forward's. Times are the PBX's wall clock.
 */
export const Cdr = z.object({
  AcctId: z.coerce.string().min(1),
  uniqueid: z.string().min(1),
  session: z.string().optional(),
  linkedid: z.string().optional(),
  src: z.string().default(''),
  dst: z.string().default(''),
  start: z.string().default(''),
  answer: z.string().default(''),
  end: z.string().default(''),
  billsec: count,
  duration: count,
  disposition: z.string().default(''),
  lastapp: z.string().default(''),
  action_type: z.string().default(''),
  /** `Inbound`, `Outbound` or `Internal`. */
  userfield: z.string().default(''),
  dstanswer: z.string().default(''),
  dstchannel_ext: z.string().default(''),
  channel_ext: z.string().default(''),
  new_src: z.string().default(''),
  recordfiles: z.string().default(''),
});

export type Cdr = z.infer<typeof Cdr>;

/**
 * The extension a follow-me leg forwards, from `FOLLOWME[3019]`: the PBX rang that extension's
 * mobile when it went unanswered. Null for any other leg.
 */
export const forwardedExtensionOf = (leg: Cdr) =>
  /FOLLOWME\[(\d+)\]/.exec(leg.action_type)?.[1] ?? null;

export const isForward = (leg: Cdr) => leg.action_type.includes('FOLLOWME');

export const isOutgoing = (leg: Cdr) => leg.userfield === 'Outbound' && !isForward(leg);

/**
 * The id that ties a call's legs together. A follow-me leg has its own `uniqueid` and the UCM
 * sends no `linkedid`, so it joins its call by `forwardParent` instead.
 */
export const callKeyOf = (leg: {
  linkedid?: string | undefined;
  session?: string | undefined;
  uniqueid: string;
}) => leg.linkedid || leg.session || leg.uniqueid;

/** The customer's number: who called in, or who an operator called. */
export const customerPhoneOf = (leg: Cdr) => (isOutgoing(leg) ? leg.dst : leg.src);

/** The queue a leg went through, from `QUEUE[6500]` in its action type. */
export const queueOf = (leg: Cdr) => /QUEUE\[([^\]]+)\]/.exec(leg.action_type)?.[1] ?? null;

/** Whether the leg held the caller for a queue or an operator, past the phone menu. */
const reachesPeople = (leg: Cdr) =>
  ['Queue', 'Dial'].includes(leg.lastapp) || queueOf(leg) !== null;

/** The extensions a leg may name its operator by, the likeliest first. */
export const extensionsOf = (leg: Cdr) => {
  const dialled = ['Queue', 'Dial'].includes(leg.lastapp);

  return [
    forwardedExtensionOf(leg),
    ...(isOutgoing(leg)
      ? [leg.channel_ext, leg.new_src, leg.src]
      : dialled
        ? [leg.dstanswer, leg.dstchannel_ext, leg.dst]
        : []),
    leg.dstchannel_ext,
    leg.channel_ext,
    leg.dstanswer,
  ].filter((extension): extension is string => Boolean(extension));
};

/**
 * A mobile's carrier answers a forward it can't put through with its own voicemail, and the PBX
 * books that as ANSWERED. On EMJJ's PBX, callers whose forward was answered for this long or less
 * called again within 30 minutes as often as missed callers did (DECISIONS.md).
 */
const CARRIER_VOICEMAIL_SECONDS = 31;

/**
 * A person picked up: answered with talk time on a queue or dialled leg, not voicemail. A forward
 * to a mobile counts once its talk outlasts the carrier's voicemail.
 */
const isAnsweredLeg = (leg: Cdr) =>
  leg.disposition.toUpperCase() === 'ANSWERED' &&
  leg.billsec > (isForward(leg) ? CARRIER_VOICEMAIL_SECONDS : 0) &&
  ['Queue', 'Dial'].includes(leg.lastapp) &&
  !leg.action_type.includes('VM');

/** The leg whose operator the call is: the longest talk, so a transfer goes to whoever kept it. */
export const answeredLegOf = (legs: Cdr[]) =>
  legs
    .filter(isAnsweredLeg)
    .toSorted(
      (one, other) => other.billsec - one.billsec || one.AcctId.localeCompare(other.AcctId),
    )[0];

export const isVoicemailLeg = (leg: Cdr) =>
  leg.action_type.includes('VM') && leg.disposition === 'ANSWERED';

type Status = (typeof CALL_STATUSES)[number];

/**
 * How a call ended, read from all its legs: answered when an operator leg was, then voicemail,
 * busy and failed; anything else is missed. A forwarded call ends as its forwards did: the queue
 * the PBX gave up on before forwarding doesn't make it busy or failed.
 */
const statusOf = (legs: Cdr[]): Status => {
  if (legs.some(isAnsweredLeg)) return 'answered';

  if (legs.some(isVoicemailLeg)) return 'voicemail';

  const last = legs.some(isForward) ? legs.filter(isForward) : legs;
  const dispositions = new Set(last.map((leg) => leg.disposition.toUpperCase()));

  if (dispositions.has('BUSY')) return 'busy';

  if (dispositions.has('FAILED')) return 'failed';

  return 'missed';
};

/** A CDR's wall-clock time on a PBX in `timeZone`, or null when it has none. */
export const pbxTime = (value: string, timeZone: string) => {
  const parts = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(value.trim());

  if (!parts) return null;

  const [, year, month, day, hour, minute, second] = parts.map(Number);

  return new Date(
    new TZDate(
      year ?? 0,
      (month ?? 1) - 1,
      day ?? 1,
      hour ?? 0,
      minute ?? 0,
      second ?? 0,
      timeZone,
    ).getTime(),
  );
};

/**
 * Where a call's recording sits on the PBX, `<dir>/<file>`: the leg's `recordfiles`
 * names it (`2026-11/auto-1731650000-1001-99112233.wav@`), and queue calls are under `queue`.
 */
export const recordingOf = (leg: Cdr | undefined) => {
  // `@` separates the files, and recapi takes the first one's bare name.
  const first = leg?.recordfiles
    .split(/[@,]/)
    .map((entry) => entry.trim())
    .find(Boolean);

  // A mailbox file is safe to use only when the PBX names it on this leg.
  if (first?.startsWith('voicemail/'))
    return /^voicemail\/(?:[\w-]+\/)+[\w-]+\.wav$/i.test(first) ? first : null;

  const file = first?.split('/').findLast(Boolean);

  if (!leg || !file) return null;

  const dir = ['QUEUE', 'TRANSFER'].some((kind) => leg.action_type.includes(kind))
    ? 'queue'
    : 'monitor';

  return `${dir}/${file}`;
};

const at = (time: number) => (Number.isFinite(time) ? new Date(time) : null);

/**
 * What a call's legs say of it, in any order they came. It started with its first leg and
 * ended with its last; it reached a queue or an operator with the first leg that held the
 * caller past the phone menu; its first answer is when a person picked up, and the longest
 * talk is its operator, duration and recording.
 */
export const callOfLegs = (legs: Cdr[], timeZone: string) => {
  const times = (pick: (leg: Cdr) => string, of = legs) =>
    of.map((leg) => pbxTime(pick(leg), timeZone)?.getTime()).filter((time) => time !== undefined);

  const answered = answeredLegOf(legs);
  const inOrder = legs.toSorted((one, other) => one.start.localeCompare(other.start));

  return {
    status: statusOf(legs),
    answered,
    queue: inOrder.map(queueOf).find((queue) => queue !== null) ?? null,
    startedAt: at(Math.min(...times((leg) => leg.start))),
    queuedAt: at(Math.min(...times((leg) => leg.start, legs.filter(reachesPeople)))),
    answeredAt: at(Math.min(...times((leg) => leg.answer, legs.filter(isAnsweredLeg)))),
    endedAt: at(Math.max(...times((leg) => leg.end))),
    durationSec: answered?.billsec ?? null,
    recordingFile: recordingOf(answered ?? legs.find(isVoicemailLeg)),
  };
};
