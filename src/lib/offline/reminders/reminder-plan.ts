import { FIRST_REMINDER_DELAY_MS } from "../constants";
import { reminderSchedule, type ReminderKind } from "./reminder-schedule";
import type { QueuedScan } from "../queue/types";

export const REMINDER_ID_PREFIX = "offline-scans-reminder-";

/** Reminders use these identifiers and no others, so scheduling again replaces them. */
export const REMINDER_IDS: string[] = Array.from({ length: 10 }, (_, i) => `${REMINDER_ID_PREFIX}${i}`);

export type ReminderPermission = "granted" | "denied" | "undetermined";

export interface PlannedReminder {
  id: string;
  at: number;
  kind: ReminderKind;
}

export interface ReminderPlan {
  /** Identifiers to cancel first, always the whole fixed set. */
  cancel: string[];
  schedule: PlannedReminder[];
}

/**
 * What to do with the reminders for the scans still waiting.
 *
 * Always cancels the fixed set first (replace, never stack). Schedules only for
 * waiting scans and only when notifications were allowed. `keepCadence` is for a
 * background run: it keeps the hour-after-backgrounding rhythm the app set,
 * instead of pushing the first reminder an hour past every run.
 */
export function planReminders(input: {
  waiting: QueuedScan[];
  now: number;
  permission: ReminderPermission;
  /** Fire times of reminders already scheduled. */
  existingAts: number[];
  keepCadence: boolean;
}): ReminderPlan {
  const cancel = [...REMINDER_IDS];
  if (input.permission !== "granted" || input.waiting.length === 0) return { cancel, schedule: [] };

  const times = input.waiting.map((scan) => Date.parse(scan.scannedAt)).filter((t) => !Number.isNaN(t));
  if (times.length === 0) return { cancel, schedule: [] };

  const upcoming = input.existingAts.filter((at) => at > input.now);
  const anchor =
    input.keepCadence && upcoming.length > 0 ? Math.min(...upcoming) - FIRST_REMINDER_DELAY_MS : input.now;

  const schedule = reminderSchedule({
    waitingCount: input.waiting.length,
    oldestScannedAt: new Date(Math.min(...times)).toISOString(),
    now: anchor,
  })
    .filter((reminder) => reminder.at > input.now)
    .slice(0, REMINDER_IDS.length)
    .map((reminder, i) => ({ id: REMINDER_IDS[i], at: reminder.at, kind: reminder.kind }));

  return { cancel, schedule };
}

/**
 * Whether the saved screen offers reminders: only until the employee has
 * answered the system question once. A refusal is final, so it is not offered
 * again.
 */
export function shouldOfferReminders(permission: ReminderPermission): boolean {
  return permission === "undetermined";
}
