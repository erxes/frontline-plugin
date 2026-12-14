import { z } from 'zod';

/** Where the last pull left off in INBOX. A new `uidValidity` means the uids started over. */
export const SyncState = z.object({
  uidValidity: z.string().min(1),
  lastUid: z.number().int().nonnegative(),
});

export const MAIL_REPAIR =
  'Check IMAP and SMTP settings, then reconnect the mailbox and verify delivery.';

export const retryState = (state: unknown) =>
  z
    .object({ failedRuns: z.number().int().nonnegative(), retryAt: z.number().optional() })
    .safeParse(state).data;

export const syncFailure = (state: unknown) =>
  !SyncState.safeParse(state).success || retryState(state)?.failedRuns ? MAIL_REPAIR : null;
