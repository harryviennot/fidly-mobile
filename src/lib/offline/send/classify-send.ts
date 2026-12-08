/**
 * What one send attempt means for the scan that was sent.
 *
 * The send replays the live scan request with the scan's original key, so the
 * server's answers are the live route's answers. A refusal the server will
 * repeat on every try (unknown card, full cap, too old) ends the scan as not
 * added. A condition that can clear by itself (server down, session expired,
 * member or billing paused) keeps it waiting. 429 asks the loop to wait.
 * No connection at all stops the whole run.
 */

import { NETWORK_UNREACHABLE, REQUEST_TIMEOUT } from "../../../api/errors";
import { errorCode, errorStatus } from "../../../utils/apiErrors";
import { DEFAULT_PAUSE_MS, MIN_PAUSE_MS } from "../constants";
import type { NotAddedReason, RetryNote } from "../queue/types";

export type SendResult = { ok: true } | { ok: false; error: unknown };

export type SendVerdict =
  | { kind: "sent" }
  | { kind: "not_added"; reason: NotAddedReason }
  | { kind: "retry_later"; note: RetryNote }
  | { kind: "pause"; ms: number }
  | { kind: "stop" };

const NOT_ADDED_BY_CODE: Record<string, NotAddedReason> = {
  SCAN_TOO_OLD: "too_old",
  SCANNED_AT_INVALID: "time_invalid",
  OFFLINE_SCANS_OFF: "offline_off",
  EARNING_CAP_REACHED: "limit_reached",
  CLIENT_KEY_CONFLICT: "key_conflict",
  AMOUNT_REQUIRED: "program_changed",
  PROGRAM_TYPE_CHANGED: "program_changed",
};

const RETRY_BY_CODE: Record<string, RetryNote> = {
  [REQUEST_TIMEOUT]: "timeout",
  MEMBER_PAUSED: "member_paused",
  BILLING_REQUIRED: "billing",
  CHECKOUT_REQUIRED: "billing",
};

function retryAfterMs(error: unknown): number | undefined {
  const value = (error as { retryAfterMs?: unknown } | null)?.retryAfterMs;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function classifySend(result: SendResult): SendVerdict {
  if (result.ok) return { kind: "sent" };

  const { error } = result;
  const code = errorCode(error);
  const status = errorStatus(error);

  if (code === NETWORK_UNREACHABLE) return { kind: "stop" };
  if (status === 429) {
    return { kind: "pause", ms: Math.max(retryAfterMs(error) ?? DEFAULT_PAUSE_MS, MIN_PAUSE_MS) };
  }

  if (code?.startsWith("LOCATION_")) return { kind: "not_added", reason: "location_not_allowed" };
  if (code && NOT_ADDED_BY_CODE[code]) return { kind: "not_added", reason: NOT_ADDED_BY_CODE[code] };
  if (code && RETRY_BY_CODE[code]) return { kind: "retry_later", note: RETRY_BY_CODE[code] };

  if (status === 401) return { kind: "retry_later", note: "session" };
  if (status === 402) return { kind: "retry_later", note: "billing" };
  if (status === 403) return { kind: "retry_later", note: "access" };
  if (status === 404) return { kind: "not_added", reason: "card_not_found" };
  if (status === 408) return { kind: "retry_later", note: "timeout" };
  if (status !== undefined && status >= 500) return { kind: "retry_later", note: "server" };
  // Any other 4xx is the server declining this exact request, and it will again.
  if (status !== undefined && status >= 400) return { kind: "not_added", reason: "rejected" };

  return { kind: "retry_later", note: "unexpected" };
}
