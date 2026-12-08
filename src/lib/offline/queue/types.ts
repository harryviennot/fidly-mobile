/** What the scan does to the card: add stamps, or add points for a ticket amount. */
export type ScanAction = "stamp" | "points";

/** `waiting` is sent on the next run; `not_added` is final and only waits to be seen and removed. */
export type QueuedScanStatus = "waiting" | "not_added";

/** Why a scan will never be counted. Stable codes: the UI translates them. */
export type NotAddedReason =
  /** Older than seven days when it came up for sending. */
  | "too_old"
  /** The server could not accept the time on the scan (phone clock far off, or dated before the employee joined). */
  | "time_invalid"
  /** The server does not know the card, or it belongs to another shop. */
  | "card_not_found"
  /** The customer's earning limit was already full for the scan's window. */
  | "limit_reached"
  /** The key was already used for a different scan. */
  | "key_conflict"
  /** The shop switched between stamps and points before the scan was sent. */
  | "program_changed"
  /** The location is missing or not one this employee may scan at. */
  | "location_not_allowed"
  /** Offline scanning was turned off, for the shop or for this employee, before this scan was made. */
  | "offline_off"
  /** Any other refusal the server will repeat on every try. */
  | "rejected";

/** Why the last try left the scan waiting. Stable codes: the UI translates them. */
export type RetryNote =
  | "timeout"
  | "server"
  /** Sign-in refused (401). */
  | "session"
  | "member_paused"
  /** The shop's subscription needs attention. */
  | "billing"
  /** The employee no longer has access to the shop. */
  | "access"
  | "unexpected";

/** One scan saved on the phone, waiting to be sent or finally not added. */
export interface QueuedScan {
  /** Idempotency key, minted when the scan was first attempted. Never changes. */
  clientKey: string;
  /** The employee who saved it; only they ever see or send it. */
  userId: string;
  businessId: string;
  /** The raw QR value: the customer's enrollment id. */
  qrId: string;
  action: ScanAction;
  /** Stamps for one scan (stepper). Absent means 1. */
  quantity?: number;
  /** Ticket amount for a points scan. */
  amount?: number;
  locationId?: string;
  /** When the employee scanned, ISO 8601 with offset (`Z` is fine). */
  scannedAt: string;
  status: QueuedScanStatus;
  reason?: NotAddedReason;
  note?: RetryNote;
  /** Sends that left it waiting. */
  attempts: number;
}

/** What the scan screen hands over; the queue adds status and attempts. */
export type NewQueuedScan = Omit<QueuedScan, "status" | "reason" | "note" | "attempts">;
