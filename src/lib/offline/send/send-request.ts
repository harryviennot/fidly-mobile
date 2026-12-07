import { MUTATION_TIMEOUT_MS, apiFetch } from "../../../api/client";
import { buildQueuedScanRequest } from "./scan-request";
import type { QueuedScan } from "../queue/types";

/**
 * Sends one saved scan through the app's API client (auth headers, request
 * budget, one silent session refresh on 401). Resolves on 2xx, a replay
 * included; throws the transport's `ApiError` otherwise, untranslated, for
 * `classifySend` to read.
 */
export async function sendQueuedScan(scan: QueuedScan): Promise<unknown> {
  const { endpoint, init } = buildQueuedScanRequest(scan);
  return apiFetch<unknown>(endpoint, init, { timeoutMs: MUTATION_TIMEOUT_MS });
}
