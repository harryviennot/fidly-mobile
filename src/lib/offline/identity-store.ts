/**
 * What the phone remembers about each signed-in employee so the app can open
 * with no connection: refreshed on every online load, one record per employee
 * in an injected string storage (the encrypted store on the phone).
 *
 * Never customer data: who the employee is, their shops, and the locations
 * they may scan at. Updates are serialized per employee so a shop list and a
 * location list arriving together both land. Recording is best effort: a
 * storage failure is reported and never reaches the online load that called it.
 */

import type { Membership, ScannableLocationsResponse } from "../../types/api";
import {
  parseIdentityCache,
  serializeIdentityCache,
  type OfflineIdentityCache,
} from "./identity-cache";
import type { StringStorage } from "./queue-store";

export type IdentityStorageEvent =
  | { kind: "unreadable"; userId: string; error: unknown }
  | { kind: "corrupt"; userId: string }
  | { kind: "write_failed"; userId: string; error: unknown };

export interface IdentityStore {
  /** The employee's remembered identity, or null when there is none or it cannot be read. Never throws. */
  load(userId: string): Promise<OfflineIdentityCache | null>;
  /** An online load of the shop list: refreshes the last-online time and drops locations of shops no longer listed. */
  recordMemberships(who: { userId: string; email?: string | null }, memberships: Membership[]): Promise<void>;
  /** An online load of one shop's scannable locations. Ignored until the shop list has been recorded. */
  recordLocations(userId: string, businessId: string, response: ScannableLocationsResponse): Promise<void>;
  /** Forgets the employee (sign-out, revoked session). */
  clear(userId: string): Promise<void>;
}

export function identityStorageKey(userId: string): string {
  return `offline-identity.v1.${userId}`;
}

const chains = new Map<string, Promise<unknown>>();

function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).then(task, task);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  chains.set(key, tail);
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });
  return run;
}

export function createIdentityStore({
  storage,
  now,
  report,
}: {
  storage: StringStorage;
  now: () => number;
  report?: (event: IdentityStorageEvent) => void;
}): IdentityStore {
  function tell(event: IdentityStorageEvent) {
    try {
      report?.(event);
    } catch {
      // A broken reporter must not take the cache down with it.
    }
  }

  async function read(userId: string): Promise<OfflineIdentityCache | null> {
    let raw: string | null;
    try {
      raw = await storage.getItem(identityStorageKey(userId));
    } catch (error) {
      tell({ kind: "unreadable", userId, error });
      return null;
    }
    if (!raw) return null;
    const parsed = parseIdentityCache(raw);
    if (!parsed || parsed.userId !== userId) {
      tell({ kind: "corrupt", userId });
      return null;
    }
    return parsed;
  }

  function update(
    userId: string,
    change: (existing: OfflineIdentityCache | null) => OfflineIdentityCache | null,
  ): Promise<void> {
    return serialized(identityStorageKey(userId), async () => {
      const next = change(await read(userId));
      if (!next) return;
      try {
        await storage.setItem(identityStorageKey(userId), serializeIdentityCache(next));
      } catch (error) {
        tell({ kind: "write_failed", userId, error });
      }
    });
  }

  return {
    load: (userId) => serialized(identityStorageKey(userId), () => read(userId)),

    recordMemberships({ userId, email }, memberships) {
      return update(userId, (existing) => {
        const listed = new Set(memberships.map((m) => m.business_id));
        const kept = Object.fromEntries(
          Object.entries(existing?.locations ?? {}).filter(([businessId]) => listed.has(businessId)),
        );
        return {
          userId,
          email: email ?? existing?.email ?? null,
          lastOnlineAt: now(),
          memberships,
          locations: kept,
        };
      });
    },

    recordLocations(userId, businessId, response) {
      return update(userId, (existing) =>
        existing
          ? { ...existing, lastOnlineAt: now(), locations: { ...existing.locations, [businessId]: response } }
          : null,
      );
    },

    clear(userId) {
      return serialized(identityStorageKey(userId), async () => {
        try {
          await storage.removeItem(identityStorageKey(userId));
        } catch (error) {
          tell({ kind: "write_failed", userId, error });
        }
      });
    },
  };
}
