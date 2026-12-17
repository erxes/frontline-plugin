import { ORPCError } from '@orpc/server';

import { z } from 'zod';
import { reportSoon } from '../../catalog.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { currentConnection, integrationAccounts } from '#/db/integrations.ts';
import { writes } from '#/orpc.ts';
import {
  Account,
  accountColumns,
  accountRow,
  Into,
  intoChannel,
  saveAccount,
} from '../../store.ts';
import { MissedText, Phone, RecordUrl } from './call.ts';
import { newKey } from './connect.ts';
import { EXTENSION, saveLines } from './lines.ts';

/** The members who answer the line, by the operator number CallPro posts as a call's `owner`. */
const Operators = z
  .array(
    z.object({
      userId: z.string().min(1),
      extension: z
        .string()
        .trim()
        .regex(EXTENSION, "An operator is CallPro's number for them, such as 101"),
    }),
  )
  .max(500);

/** Connects a CallPro line by its number; CallPro posts its calls to the address frontline gives. */
const connect = writes(PERMISSIONS.integrationManage)
  .route({ summary: 'Connect a CallPro line by its phone number, with where it keeps recordings' })
  .input(z.object({ phone: Phone, recordUrl: RecordUrl, ...Into }))
  .output(Account)
  .handler(async ({ input, context: { tx, afterCommit, member } }) => {
    afterCommit(() => reportSoon(member.orgId));

    return saveAccount(
      tx,
      member,
      {
        provider: 'callpro',
        externalId: input.phone,
        name: input.phone,
        config: { phone: input.phone, recordUrl: input.recordUrl },
        secret: {},
        webhookKey: newKey(),
      },
      await intoChannel(tx, member, input.channelId),
    );
  });

/**
 * Saves a CallPro line's recordings address and its operators: the member behind a call's `owner`
 * takes its conversation, as the old integration assigned it.
 */
const saveSettings = writes(PERMISSIONS.integrationManage)
  .route({
    summary:
      "Save a CallPro line's recordings address, missed-call text and its operators by number",
  })
  .input(
    z.object({
      accountId: z.string(),
      recordUrl: RecordUrl,
      missedText: MissedText.optional(),
      operators: Operators,
    }),
  )
  .output(Account)
  .handler(async ({ input, context: { tx, member } }) => {
    const row = await accountRow(tx, input.accountId);

    if (row.provider !== 'callpro')
      throw new ORPCError('NOT_FOUND', { message: 'No such CallPro line' });

    const [saved] = await tx
      .update(integrationAccounts)
      .set({
        config: {
          ...row.config,
          recordUrl: input.recordUrl,
          ...(input.missedText !== undefined && { missedText: input.missedText }),
        },
      })
      .where(currentConnection(row))
      .returning(accountColumns);

    if (!saved) throw new ORPCError('NOT_FOUND');

    await saveLines(tx, member.orgId, row.id, { queues: [], operators: input.operators });

    return saved;
  });

export const callProProcedures = { connect, saveSettings };
