import {
  FIRST_REMINDER_DELAY_MS,
  LAST_REMINDER_LEAD_MS,
  MAX_SCAN_AGE_MS,
  MIN_GAP_BEFORE_LAST_MS,
  REMINDER_INTERVAL_MS,
} from "../constants";

export type ReminderKind = "first" | "daily" | "last";

export interface Reminder {
  /** When to fire, epoch milliseconds. */
  at: number;
  /** `last` is the one that says the waiting scans are about to be lost. */
  kind: ReminderKind;
}

/**
 * When to remind the employee that scans are still waiting: an hour from now,
 * then every 24 hours, the last one a day before the oldest waiting scan
 * expires. Nothing for an empty queue and nothing at or after the expiry. A
 * scan with less than a day left gets just the `last` reminder an hour from
 * now; a daily reminder within 12 hours of the last one is left out.
 */
export function reminderSchedule(input: {
  waitingCount: number;
  /** `scannedAt` of the oldest waiting scan. */
  oldestScannedAt: string;
  now: number;
}): Reminder[] {
  const oldest = Date.parse(input.oldestScannedAt);
  if (input.waitingCount <= 0 || Number.isNaN(oldest)) return [];

  const expiresAt = oldest + MAX_SCAN_AGE_MS;
  const firstAt = input.now + FIRST_REMINDER_DELAY_MS;
  if (firstAt >= expiresAt) return [];

  const lastAt = Math.max(expiresAt - LAST_REMINDER_LEAD_MS, firstAt);
  const reminders: Reminder[] = [];
  for (let at = firstAt; at < lastAt; at += REMINDER_INTERVAL_MS) {
    const isFirst = at === firstAt;
    if (!isFirst && lastAt - at < MIN_GAP_BEFORE_LAST_MS) continue;
    reminders.push({ at, kind: isFirst ? "first" : "daily" });
  }
  reminders.push({ at: lastAt, kind: "last" });
  return reminders;
}
