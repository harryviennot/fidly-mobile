/**
 * What the phone remembers about the signed-in employee so the app can open
 * with no connection: who they are, their shops and the locations they may
 * scan at, and when this was last refreshed online. Pure: the caller reads
 * and writes the text wherever it keeps it.
 */

import type { Membership, ScannableLocationsResponse } from "../../../types/api";
import { CLOCK_SKEW_TOLERANCE_MS, OFFLINE_SESSION_MAX_AGE_MS } from "../constants";

export const IDENTITY_CACHE_VERSION = 1;

export interface OfflineIdentityCache {
  userId: string;
  /** The address the employee signed in with, when the server gave one. */
  email?: string | null;
  /** Epoch ms of the last load that reached the server. */
  lastOnlineAt: number;
  memberships: Membership[];
  /** Scannable locations by business id. */
  locations: Record<string, ScannableLocationsResponse>;
}

export type LaunchDecision = "offline_session" | "welcome";

/**
 * Whether the app may open straight into the employee's shops with no
 * connection: only when a session is stored, the cached identity is the same
 * person, and it was refreshed less than seven days ago. A cached time ahead
 * of the clock by more than a few minutes is not trusted.
 */
export function decideLaunch(input: {
  cache: OfflineIdentityCache | null;
  hasStoredSession: boolean;
  /** The user the stored session belongs to, when the caller can read it. */
  sessionUserId?: string | null;
  now: number;
}): LaunchDecision {
  const { cache } = input;
  if (!cache || !input.hasStoredSession) return "welcome";
  if (input.sessionUserId && input.sessionUserId !== cache.userId) return "welcome";

  const age = input.now - cache.lastOnlineAt;
  if (age < -CLOCK_SKEW_TOLERANCE_MS) return "welcome";
  return age < OFFLINE_SESSION_MAX_AGE_MS ? "offline_session" : "welcome";
}

export function serializeIdentityCache(cache: OfflineIdentityCache): string {
  return JSON.stringify({ v: IDENTITY_CACHE_VERSION, ...cache });
}

/** The stored text as a cache, or null when it is absent, damaged or from another version. */
export function parseIdentityCache(raw: string | null | undefined): OfflineIdentityCache | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.v !== IDENTITY_CACHE_VERSION) return null;
  if (typeof v.userId !== "string" || v.userId.length === 0) return null;
  if (typeof v.lastOnlineAt !== "number" || !Number.isFinite(v.lastOnlineAt)) return null;
  if (!Array.isArray(v.memberships)) return null;
  if (!v.locations || typeof v.locations !== "object" || Array.isArray(v.locations)) return null;
  return {
    userId: v.userId,
    ...(typeof v.email === "string" ? { email: v.email } : {}),
    lastOnlineAt: v.lastOnlineAt,
    memberships: v.memberships as Membership[],
    locations: v.locations as Record<string, ScannableLocationsResponse>,
  };
}
