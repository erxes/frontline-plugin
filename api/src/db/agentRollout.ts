import { z } from 'zod';

/**
 * How an integration's agent answers: `autopilot` sends its answers to the customer, `shadow`
 * keeps each one as a draft a member sends, edits or dismisses (`agentDrafts`). People answer an
 * integration without an agent.
 */
export const AGENT_MODES = ['autopilot', 'shadow'] as const;

const Hour = z.number().int().min(0).max(24);

/** Whether the runtime knows `zone` as a time zone. */
const isTimeZone = (zone: string) => {
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: zone }));
  } catch {
    return false;
  }
};

/**
 * When an integration's agent works: `days` (0 is Sunday) from `startHour` to `endHour` in
 * `timeZone` are business hours, and the agent works outside them with `after_hours`, or only
 * within them with `business_hours`. Without a schedule it always works. The column's type, and
 * the schema `integrations.setAgent` parses.
 */
export const AgentSchedule = z
  .object({
    timeZone: z.string().max(100).refine(isTimeZone, 'an IANA time zone such as Asia/Ulaanbaatar'),
    days: z.array(z.number().int().min(0).max(6)).max(7),
    startHour: Hour,
    endHour: Hour,
    mode: z.enum(['after_hours', 'business_hours']),
  })
  .refine((schedule) => schedule.startHour < schedule.endHour, 'Start before the end hour');

export type AgentSchedule = z.output<typeof AgentSchedule>;
