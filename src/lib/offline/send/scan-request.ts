import { buildPointsBody, buildStampBody } from "../../../api/scanRequests";
import type { QueuedScan } from "../queue/types";

/**
 * The live scan request for a saved scan: `POST /stamps/{business}/{card}`
 * with the body the scan screens build, plus `scanned_at`, always under the
 * scan's original `client_key` so a scan that already landed answers as a
 * replay. Never carries `cap_override`: nobody can waive a cap offline. Both
 * path segments are encoded, so an id from a link cannot reach another route.
 */
export function buildQueuedScanRequest(scan: QueuedScan): { endpoint: string; init: RequestInit } {
  const common = { locationId: scan.locationId, clientKey: scan.clientKey };
  const base =
    scan.action === "points"
      ? buildPointsBody({ ...common, amount: scan.amount ?? 0 })
      : buildStampBody({ ...common, quantity: scan.quantity });

  return {
    endpoint: `/stamps/${encodeURIComponent(scan.businessId)}/${encodeURIComponent(scan.qrId)}`,
    init: { method: "POST", body: JSON.stringify({ ...base, scanned_at: scan.scannedAt }) },
  };
}
