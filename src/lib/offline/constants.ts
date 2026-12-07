const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** A saved scan older than this is never sent (the server refuses it too). */
export const MAX_SCAN_AGE_MS = 7 * DAY_MS;

/** Waiting scans one employee may hold on this phone. */
export const QUEUE_LIMIT = 200;

/** A waiting scan for the same card saved this recently triggers the double-scan warning. */
export const DUPLICATE_WINDOW_MS = 10 * MINUTE_MS;

/** How long to wait after a 429 that carried no `Retry-After`. */
export const DEFAULT_PAUSE_MS = 60_000;

/** The shortest wait after a 429, so a `Retry-After: 0` cannot become a hot loop. */
export const MIN_PAUSE_MS = 1_000;

/** A longer wait than this ends the send run instead of holding the send lock asleep. */
export const MAX_PAUSE_MS = 5 * MINUTE_MS;

/** Consecutive 429s one scan may meet before the run ends and tries later. */
export const MAX_PAUSES_PER_SCAN = 5;

/** How long a cached identity lets an employee open the app with no connection. */
export const OFFLINE_SESSION_MAX_AGE_MS = 7 * DAY_MS;

/** A cached time this far ahead of the clock is a clock correction, not the future. */
export const CLOCK_SKEW_TOLERANCE_MS = 5 * MINUTE_MS;

/** First reminder after the app leaves the screen with scans waiting. */
export const FIRST_REMINDER_DELAY_MS = HOUR_MS;

/** Gap between the daily reminders. */
export const REMINDER_INTERVAL_MS = DAY_MS;

/** The last reminder fires this long before the oldest waiting scan expires. */
export const LAST_REMINDER_LEAD_MS = DAY_MS;

/** A daily reminder closer than this to the last one is dropped. */
export const MIN_GAP_BEFORE_LAST_MS = 12 * HOUR_MS;
