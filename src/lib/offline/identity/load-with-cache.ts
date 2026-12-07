/**
 * Loads the shop list and a shop's scannable locations from the server and
 * falls back to what the phone remembers when the connection is down.
 *
 * Only "nothing could be sent" and "no answer in time" fall back. A refusal
 * (removed from the team, expired session, server fault) is the server's answer
 * and is never covered by an older one. A failure carries a kind the screens
 * translate, never the transport's code.
 */

import { NETWORK_UNREACHABLE, REQUEST_TIMEOUT } from "../../../api/errors";
import type { Membership, ScannableLocationsResponse } from "../../../types/api";
import { errorCode } from "../../../utils/apiErrors";
import type { IdentityStore } from "./identity-store";

export type LoadFailure = "network" | "other";

export type Loaded<T> =
  | { ok: true; data: T; source: "network" | "cache" }
  | { ok: false; failure: LoadFailure };

/** The request failed for lack of a usable connection. */
export function isNetworkFailure(error: unknown): boolean {
  const code = errorCode(error);
  return code === NETWORK_UNREACHABLE || code === REQUEST_TIMEOUT;
}

interface Common {
  userId: string;
  /** The offline session: no network request is made at all. */
  offline: boolean;
  identity: IdentityStore;
  /** False once the employee has left, so a late answer is not remembered. */
  canRecord?: () => boolean;
}

/** One answer the phone can fetch, remember and read back. */
interface Source<T> {
  offline: boolean;
  fetch: () => Promise<T>;
  /** What the phone remembers, or null when it holds no usable answer. */
  fromCache: () => Promise<T | null>;
  /** Remembers a fresh answer; best effort. */
  remember: (data: T) => void;
}

async function loadWithCache<T>({ offline, fetch, fromCache, remember }: Source<T>): Promise<Loaded<T>> {
  const cached = async (): Promise<Loaded<T>> => {
    const data = await fromCache();
    return data ? { ok: true, data, source: "cache" } : { ok: false, failure: "network" };
  };

  if (offline) return cached();
  try {
    const data = await fetch();
    remember(data);
    return { ok: true, data, source: "network" };
  } catch (error) {
    return isNetworkFailure(error) ? cached() : { ok: false, failure: "other" };
  }
}

export function loadMemberships({
  userId,
  email,
  offline,
  fetch,
  identity,
  canRecord = () => true,
}: Common & { email?: string | null; fetch: () => Promise<Membership[]> }): Promise<Loaded<Membership[]>> {
  return loadWithCache({
    offline,
    fetch,
    // An empty remembered list says nothing about the team, so it is no answer.
    fromCache: async () => {
      const cached = await identity.load(userId);
      return cached && cached.memberships.length > 0 ? cached.memberships : null;
    },
    remember: (data) => {
      if (canRecord()) void identity.recordMemberships({ userId, email }, data);
    },
  });
}

export function loadScannableLocations({
  userId,
  businessId,
  offline,
  fetch,
  identity,
  canRecord = () => true,
}: Common & {
  businessId: string;
  fetch: () => Promise<ScannableLocationsResponse>;
}): Promise<Loaded<ScannableLocationsResponse>> {
  return loadWithCache({
    offline,
    fetch,
    fromCache: async () => (await identity.load(userId))?.locations[businessId] ?? null,
    remember: (data) => {
      if (canRecord()) void identity.recordLocations(userId, businessId, data);
    },
  });
}

/** How many shops' locations are asked for at once. */
export const PREFETCH_CONCURRENCY = 3;

/** The most shops one online load remembers locations for. */
export const PREFETCH_MAX_SHOPS = 20;

/**
 * After an online shop-list load, remembers the scannable locations of the
 * shops the employee belongs to (all but `except`, which the location screen
 * loads itself), so any of them can be scanned offline later. A few at a time,
 * at most `PREFETCH_MAX_SHOPS`; a shop that fails is skipped and keeps what the
 * phone already remembers for it. Never throws.
 */
export async function prefetchScannableLocations({
  userId,
  memberships,
  except,
  fetch,
  identity,
  canRecord = () => true,
}: {
  userId: string;
  memberships: Membership[];
  except?: string | null;
  fetch: (businessId: string) => Promise<ScannableLocationsResponse>;
  identity: IdentityStore;
  canRecord?: () => boolean;
}): Promise<void> {
  const queue = [...new Set(memberships.map((m) => m.business_id))]
    .filter((businessId) => businessId !== except)
    .slice(0, PREFETCH_MAX_SHOPS);

  async function worker(): Promise<void> {
    for (let businessId = queue.shift(); businessId !== undefined; businessId = queue.shift()) {
      if (!canRecord()) return;
      try {
        const response = await fetch(businessId);
        if (canRecord()) await identity.recordLocations(userId, businessId, response);
      } catch {
        // Quiet on purpose: the shop is scanned online as usual, and the next online load tries again.
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(PREFETCH_CONCURRENCY, queue.length) }, worker));
}
