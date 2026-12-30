import { toIsoDay } from 'erxes-ui';

/** A saved moment as the local day the pickers take, `YYYY-MM-DD`. */
export const isoDayOf = (date: Date | null) => (date ? toIsoDay(date) : null);

/** A day a picker saved, as that local day's midnight. */
export const fromIsoDay = (day: string | null) => (day ? new Date(`${day}T00:00:00`) : null);
