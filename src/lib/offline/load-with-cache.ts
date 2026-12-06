/**
 * Loads the shop list and a shop's scannable locations from the server and
 * falls back to what the phone remembers when the connection is down.
 *
 * Only "nothing could be sent" and "no answer in time" fall back. A refusal
 * (removed from the team, expired session, server fault) is the server's answer
 * and is never covered by an older one. A failure carries a kind the screens
 * translate, never the transport's code.
 */

import { NETWORK_UNREACHABLE, REQUEST_TIMEOUT } from "../../api/errors";
import type { Membership, ScannableLocationsResponse } from "../../types/api";
import { errorCode } from "../../utils/apiErrors";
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

export async function loadMemberships({
  userId,
  email,
  offline,
  fetch,
  identity,
  canRecord = () => true,
}: Common & { email?: string | null; fetch: () => Promise<Membership[]> }): Promise<Loaded<Membership[]>> {
  const fromCache = async (): Promise<Loaded<Membership[]>> => {
    const cached = await identity.load(userId);
    // An empty remembered list says nothing about the team, so it is no answer.
    return cached && cached.memberships.length > 0
      ? { ok: true, data: cached.memberships, source: "cache" }
      : { ok: false, failure: "network" };
  };

  if (offline) return fromCache();
  try {
    const data = await fetch();
    if (canRecord()) void identity.recordMemberships({ userId, email }, data);
    return { ok: true, data, source: "network" };
  } catch (error) {
    return isNetworkFailure(error) ? fromCache() : { ok: false, failure: "other" };
  }
}

export async function loadScannableLocations({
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
  const fromCache = async (): Promise<Loaded<ScannableLocationsResponse>> => {
    const cached = (await identity.load(userId))?.locations[businessId];
    return cached ? { ok: true, data: cached, source: "cache" } : { ok: false, failure: "network" };
  };

  if (offline) return fromCache();
  try {
    const data = await fetch();
    if (canRecord()) void identity.recordLocations(userId, businessId, data);
    return { ok: true, data, source: "network" };
  } catch (error) {
    return isNetworkFailure(error) ? fromCache() : { ok: false, failure: "other" };
  }
}
