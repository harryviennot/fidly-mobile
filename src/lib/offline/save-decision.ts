import { NETWORK_UNREACHABLE, REQUEST_TIMEOUT } from "../../api/errors";
import { errorCode, loadErrorKey } from "../../utils/apiErrors";
import type { MutationFailure } from "../../utils/apiErrors";
import type { ReconcileVerdict } from "../../utils/scanRecovery";
import { isNetworkFailure } from "./identity/load-with-cache";
import type { NewQueuedScan } from "./queue/types";

/**
 * What a failed counter request means for the offline queue.
 *
 * - `save`: the request never left the phone, so the scan is saved at once.
 * - `offer`: it was sent, never answered, and the follow-up read failed too, so
 *   the screen offers "Save for later" (safe: the same key answers as a replay).
 * - `never`: the server answered, or we know what happened, or it is a redeem,
 *   or offline scanning is off for this employee.
 */
export type OfflineSaveDecision = "save" | "offer" | "never";

export function offlineSaveDecision(input: {
  action: "stamp" | "points" | "redeem";
  failure: MutationFailure;
  /** What the follow-up read found, for a timed-out request. */
  verdict?: ReconcileVerdict;
  /** The manager waived the earning limit for this scan, which nobody can do offline. */
  capOverride?: boolean;
  /** Offline scanning is on for this employee, both owner switches (`offlineAllowed`). Absent means yes. */
  offlineAllowed?: boolean;
}): OfflineSaveDecision {
  // A reward is handed over only against the customer's live balance.
  if (input.action === "redeem") return "never";
  if (input.capOverride) return "never";
  if (input.offlineAllowed === false) return "never";
  if (input.failure === "offline") return "save";
  if (input.failure === "timeout" && input.verdict === "unknown") return "offer";
  return "never";
}

/**
 * Whether the reward controls on a scan screen may be used. Redeeming needs the
 * customer's live balance, so with no connection every redeem control is off
 * and the screen says why.
 */
export function rewardsGate(input: { online: boolean }): { canRedeem: boolean; showNote: boolean } {
  return { canRedeem: input.online, showNote: !input.online };
}

/**
 * Whether a scanned card opens the offline screen: the phone has no connection,
 * or loading the customer never reached the server or went unanswered, and the
 * employee may scan offline (absent means they may).
 */
export function opensOfflineScreen(input: {
  online: boolean;
  loadError: unknown;
  offlineAllowed?: boolean;
}): boolean {
  if (input.offlineAllowed === false) return false;
  if (!input.online) return true;
  const code = input.loadError ? errorCode(input.loadError) : undefined;
  return code === NETWORK_UNREACHABLE || code === REQUEST_TIMEOUT;
}

/**
 * The `stamp.errors` key for a customer load that failed. When offline scanning
 * is off for this employee, a load that never reached the server says so and why;
 * every other failure keeps its usual key.
 */
export function scanLoadErrorKey(error: unknown, scanning: { offlineOff: boolean }): string {
  if (scanning.offlineOff && isNetworkFailure(error)) return "errors.offlineOff";
  return loadErrorKey(error);
}

/** The request a flow just sent: what the queue needs to send it again later. */
export interface ScanAttempt {
  action: "stamp" | "points";
  /** The key the request was sent under (from the screen's ledger). */
  clientKey: string;
  businessId: string;
  qrId: string;
  locationId?: string | null;
  quantity?: number;
  amount?: number;
  /** When the employee pressed the button, epoch milliseconds. */
  startedAt: number;
}

/** The scan to save for an attempt that could not be sent, without its employee. */
export function newScanFromAttempt(attempt: ScanAttempt): Omit<NewQueuedScan, "userId"> {
  return {
    clientKey: attempt.clientKey,
    businessId: attempt.businessId,
    qrId: attempt.qrId,
    action: attempt.action,
    ...(attempt.action === "stamp" && attempt.quantity != null ? { quantity: attempt.quantity } : {}),
    ...(attempt.action === "points" && attempt.amount != null ? { amount: attempt.amount } : {}),
    ...(attempt.locationId ? { locationId: attempt.locationId } : {}),
    scannedAt: new Date(attempt.startedAt).toISOString(),
  };
}
