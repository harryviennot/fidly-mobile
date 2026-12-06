/**
 * Structured API errors.
 *
 * The backend sends `detail` in two shapes: a plain string (FastAPI's own 404s
 * and validation errors) or a dict `{code, message, ...}` for every gate
 * (`CHECKOUT_REQUIRED`, `BILLING_REQUIRED`, `LOCATION_REQUIRED`, ...). Throwing
 * `new Error(detail)` on the dict shape stringifies it to "[object Object]",
 * which is what employees used to see on the fatal error screen when a business
 * was gated. Always build errors through `toApiError`.
 *
 * Pure module with no React Native imports so it stays unit-testable.
 */

export class ApiError extends Error {
  /** Backend error code, e.g. "BILLING_REQUIRED". Absent on plain-string details. */
  readonly code?: string;
  readonly status: number;
  readonly detail?: Record<string, unknown>;
  /** How long the server asked callers to wait (`Retry-After`), when it said. */
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    status: number,
    code?: string,
    detail?: Record<string, unknown>,
    retryAfterMs?: number,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * A `Retry-After` header as milliseconds: delta-seconds or an HTTP date.
 * Anything else (absent, empty, negative, unparseable) is undefined.
 */
export function parseRetryAfter(
  header: string | null | undefined,
  now: number = Date.now(),
): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  if (/^-/.test(value)) return undefined;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/**
 * The request was sent and never answered inside its budget.
 *
 * NOT a failure: it may well have landed. The confirmation screens answer this
 * one by re-reading the customer and comparing (see utils/scanRecovery).
 */
export const REQUEST_TIMEOUT = "REQUEST_TIMEOUT";

/** Nothing left the phone, so there is nothing to reconcile. */
export const NETWORK_UNREACHABLE = "NETWORK_UNREACHABLE";

/** Status 0: no response ever existed, as opposed to a refused one. */
export function timeoutError(): ApiError {
  return new ApiError(REQUEST_TIMEOUT, 0, REQUEST_TIMEOUT);
}

export function unreachableError(): ApiError {
  return new ApiError(NETWORK_UNREACHABLE, 0, NETWORK_UNREACHABLE);
}

/** Pull the `detail` out of a parsed error body, whatever shape it arrived in. */
export function toApiError(
  body: unknown,
  status: number,
  fallback: string,
  retryAfter?: string | null,
): ApiError {
  const detail = (body as { detail?: unknown } | null | undefined)?.detail;
  const retryAfterMs = parseRetryAfter(retryAfter);

  if (typeof detail === "string" && detail.length > 0) {
    return new ApiError(detail, status, undefined, undefined, retryAfterMs);
  }

  if (detail && typeof detail === "object") {
    const d = detail as Record<string, unknown>;
    const code = typeof d.code === "string" ? d.code : undefined;
    const message =
      typeof d.message === "string" && d.message.length > 0
        ? d.message
        : (code ?? fallback);
    return new ApiError(message, status, code, d, retryAfterMs);
  }

  return new ApiError(fallback, status, undefined, undefined, retryAfterMs);
}
