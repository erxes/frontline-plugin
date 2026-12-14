import type { PluginJobDelivery } from '@erxes/core-contract';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withOrg } from '#/db/client.ts';
import { callLegs, calls } from '#/db/calls.ts';
import { connectedAccount, integrationAccounts } from '#/db/integrations.ts';
import { storeFile } from '#/modules/files.ts';
import { call, callpro, pbxOf } from './call.ts';
import { downloadCallProRecording } from './callpro.ts';
import { Cdr, isAnsweredLeg, recordingOf } from './cdr.ts';
import { downloadRecording, type Pbx, pbxAction } from './pbx.ts';
import { updateCall } from './record.ts';

const Payload = z.object({ callId: z.string() });

const RecordInfo = z.object({ recordfiles: z.string().default('') });

/**
 * Where the call's recording sits: as its CDR named it, else as the PBX finds it for the
 * answered leg, for a CDR sent before the recording was written.
 */
const recordingPath = async (pbx: Pbx, recordingFile: string | null, legs: unknown[]) => {
  if (recordingFile) return recordingFile;

  const answered = legs
    .map((leg) => Cdr.safeParse(leg).data)
    .find((leg) => leg && isAnsweredLeg(leg));

  if (!answered) return null;

  const { recordfiles } = await pbxAction(pbx, 'getRecordInfosByCall', RecordInfo, {
    id: answered.AcctId,
  });

  return recordingOf([{ ...answered, recordfiles }]);
};

/** The call's recording from its PBX or CallPro line, or null for one that keeps none. */
const recordingFrom = async (found: {
  account: typeof integrationAccounts.$inferSelect;
  recordingFile: string | null;
  callKey: string;
  legs: unknown[];
}) => {
  if (found.account.provider === 'callpro') {
    const { recordUrl } = callpro.open(found.account).account.config;

    return recordUrl ? downloadCallProRecording(recordUrl, found.callKey) : null;
  }

  if (found.account.provider !== 'call') return null;

  const pbx = pbxOf(call.open(found.account).account);
  const path = await recordingPath(pbx, found.recordingFile, found.legs);

  return path ? downloadRecording(pbx, path) : null;
};

/**
 * Copies an answered call's recording from its PBX or CallPro to core's storage and puts it on
 * the call. A provider that refuses throws, so core tries again; a call already holding its
 * recording is left.
 */
export const copyRecording = async (job: PluginJobDelivery) => {
  const { callId } = Payload.parse(job.payload);

  const found = await withOrg(job.orgId, async (tx) => {
    const [row] = await tx
      .select({
        recording: calls.recording,
        recordingFile: calls.recordingFile,
        callKey: calls.callKey,
        account: integrationAccounts,
      })
      .from(calls)
      .innerJoin(integrationAccounts, eq(integrationAccounts.id, calls.accountId))
      .where(and(connectedAccount, eq(calls.id, callId)));

    const legs = await tx
      .select({ cdr: callLegs.cdr })
      .from(callLegs)
      .where(eq(callLegs.callId, callId));

    return row && { ...row, legs: legs.map((leg) => leg.cdr) };
  });

  if (!found || found.recording) return;

  const file = await recordingFrom(found);

  if (!file) return;

  const recording = await storeFile(job.orgId, file);

  await updateCall(found.account, callId, () =>
    Promise.resolve({ recording, recordingFile: null }),
  );
};
