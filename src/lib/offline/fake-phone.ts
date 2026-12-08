/**
 * Test doubles for the offline queue: a phone's storage (real encryption over
 * in-memory key and data stores), the remembered-identity store, a clock-friendly
 * scan builder, and an `ApiError` factory. Used by the `*.test.ts` files here, never by app code.
 */

import { createHash, randomBytes } from "node:crypto";

import { ApiError } from "../../api/errors";
import { createEncryptedStore } from "../auth/encrypted-store";
import { createIdentityStore, type IdentityStore } from "./identity/identity-store";
import type { NewQueuedScan } from "./queue/types";

/** Fixed "now" for tests: a Thursday noon in UTC. */
export const NOW = Date.parse("2026-12-10T12:00:00.000Z");
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function isoAt(ms: number): string {
  return new Date(ms).toISOString();
}

/** SecureStore and AsyncStorage stand-ins behind the real encrypted store. */
export function createFakePhone() {
  const keyItems = new Map<string, string>();
  const dataItems = new Map<string, string>();
  const faults = { failWrites: false };
  const storage = createEncryptedStore({
    keys: {
      getItemAsync: async (k) => keyItems.get(k) ?? null,
      setItemAsync: async (k, v) => {
        keyItems.set(k, v);
      },
      deleteItemAsync: async (k) => {
        keyItems.delete(k);
      },
    },
    data: {
      getItem: async (k) => {
        return dataItems.get(k) ?? null;
      },
      setItem: async (k, v) => {
        if (faults.failWrites) throw new Error("disk full");
        dataItems.set(k, v);
      },
      removeItem: async (k) => {
        dataItems.delete(k);
      },
    },
    randomBytes: (n) => new Uint8Array(randomBytes(n)),
    sha256: async (bytes) => new Uint8Array(createHash("sha256").update(bytes).digest()),
    report: () => {},
  });
  return { storage, keyItems, dataItems, faults };
}

/** An employee-identity store over plain in-memory text, reading "now" as `NOW` unless given a clock. */
export function fakeIdentityStore(now: () => number = () => NOW): IdentityStore {
  const items = new Map<string, string>();
  return createIdentityStore({
    storage: {
      getItem: async (key) => items.get(key) ?? null,
      setItem: async (key, value) => {
        items.set(key, value);
      },
      removeItem: async (key) => {
        items.delete(key);
      },
    },
    now,
    report: () => {},
  });
}

let sequence = 0;

/** A card id as a scanned QR carries it: a UUID, numbered so tests can tell cards apart. */
export function cardId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

/** Two fixed cards for tests that need "the same card" and "another card". */
export const CARD_X = cardId(9001);
export const CARD_Y = cardId(9002);

/** A stamp scan for employee `user-a` at `biz-1`, saved at `NOW` unless said otherwise. */
export function newScan(overrides: Partial<NewQueuedScan> = {}): NewQueuedScan {
  sequence += 1;
  return {
    clientKey: `key-${sequence}`,
    userId: "user-a",
    businessId: "biz-1",
    qrId: cardId(sequence),
    action: "stamp",
    scannedAt: isoAt(NOW),
    ...overrides,
  };
}

/** What the transport throws for a refused request. */
export function refused(status: number, code?: string, retryAfterMs?: number): ApiError {
  return new ApiError(code ?? `API error: ${status}`, status, code, undefined, retryAfterMs);
}
