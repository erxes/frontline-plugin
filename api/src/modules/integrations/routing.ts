import { type SQLWrapper, sql } from 'drizzle-orm';
import { accountRooms } from '#/db/integrations.ts';

/**
 * The integration kinds whose account picks the integration each conversation goes to, as a
 * phone line does by queue (`providers/call/queueChannels.ts`), so each of its channels shows
 * only its own. Any other account in several channels sends everything to its oldest active
 * integration, and its conversations show in each (`inbox/shownIn.ts`), until a member picks a
 * room for one of its integrations.
 */
export const ROUTES_ITSELF: readonly string[] = ['call', 'callpro'];

/** Whether a member picked which of the account's integrations takes a room (`accountRooms`). */
export const picksRooms = (by: { accountId: SQLWrapper }) =>
  sql`exists (select 1 from ${accountRooms}
    where ${accountRooms.accountId} = ${by.accountId} and ${accountRooms.integrationId} is not null)`;
