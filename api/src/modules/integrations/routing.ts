/**
 * The integration kinds whose account picks the integration each conversation goes to, as a
 * phone line does by queue (`providers/call/queueChannels.ts`), so each of its channels shows
 * only its own. Any other account in several channels sends everything to its oldest active
 * integration, and its conversations show in each (`inbox/shownIn.ts`).
 */
export const ROUTES_ITSELF: readonly string[] = ['call', 'callpro'];
