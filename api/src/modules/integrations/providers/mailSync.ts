import { sql } from 'drizzle-orm';
import { type Tx, withOrg } from '#/db/client.ts';
import { currentConnection, integrationAccounts } from '#/db/integrations.ts';
import { deliverInbound } from '../inbound.ts';
import { receiveTicketMail } from '#/modules/tickets/mail.ts';
import type { AccountRow, Kept } from '../provider.ts';
import { stillConnected } from '../store.ts';
import { mail, pullMail, SyncState } from './mail.ts';
import { suppress } from './mailSuppressions.ts';
import type { z } from 'zod';

/** Preserve any failure a concurrent SMTP check recorded while IMAP was reading. */
const saveSyncState = (tx: Tx, row: AccountRow, state: z.infer<typeof SyncState>) =>
  tx
    .update(integrationAccounts)
    .set({ syncState: sql`${integrationAccounts.syncState} || ${JSON.stringify(state)}::jsonb` })
    .where(currentConnection(row));

export const pullInbox = async (row: AccountRow) => {
  const { account } = mail.open(row);
  const state = SyncState.parse(row.syncState);

  const pulled = await pullMail(
    account.config.imap,
    account.secret.imapPassword,
    row.externalId,
    state,
  );

  const { uidValidity } = pulled.state;

  await withOrg(row.orgId, async (tx) => {
    if (await stillConnected(tx, row)) await suppress(tx, row.orgId, row.id, pulled.suppressed);
  });
  await deliverInbound(
    row,
    pulled.messages.map(({ uid, message }) => ({
      ...message,
      uid,
      kept: message.autoReply
        ? undefined
        : (tx: Tx, kept: Kept) => receiveTicketMail(tx, row.id, kept),
    })),
    (tx, { uid }) => saveSyncState(tx, row, { uidValidity, lastUid: uid }),
  );
  await withOrg(row.orgId, (tx) => saveSyncState(tx, row, pulled.state));
};
