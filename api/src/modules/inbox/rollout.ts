import { and, eq, isNotNull } from 'drizzle-orm';
import type { AgentSchedule } from '#/db/agentRollout.ts';
import { integrations } from '#/db/inbox.ts';

/** An integration whose agent sends its answers to customers itself, at least some of the time. */
export const onAutopilot = and(
  isNotNull(integrations.agentId),
  eq(integrations.agentMode, 'autopilot'),
);

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Whether an agent with `schedule` works at `at`: always without one. */
export const agentWorksAt = (schedule: AgentSchedule | null, at = new Date()) => {
  if (!schedule) return true;

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: schedule.timeZone,
    weekday: 'short',
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(at);

  const day = WEEKDAYS.indexOf(parts.find((part) => part.type === 'weekday')?.value ?? '');
  const hour = Number(parts.find((part) => part.type === 'hour')?.value);

  const open = schedule.days.includes(day) && hour >= schedule.startHour && hour < schedule.endHour;

  return schedule.mode === 'business_hours' ? open : !open;
};
