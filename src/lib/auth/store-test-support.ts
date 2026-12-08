/**
 * Doubles for the encrypted store and its keychain: the iOS keychain as
 * expo-secure-store drives it, and node's SHA-256 and random bytes. Only the
 * test files import it.
 */
import { createHash, randomBytes } from "node:crypto";

import type { SecureStoreLike, SecureStoreOptions } from "./keychain-key-store";

export const nodeSha256 = async (bytes: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(createHash("sha256").update(bytes).digest());

export const nodeRandomBytes = (count: number): Uint8Array => new Uint8Array(randomBytes(count));

export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 1;
export const WHEN_UNLOCKED = 5;
export const DEFAULT_SERVICE = "app";

export interface KeychainRow {
  value: string;
  accessible: number;
}

/**
 * The iOS keychain as expo-secure-store drives it: a row is addressed by
 * service and key, a write to an existing row replaces its value and leaves its
 * accessibility class alone, and an item readable only when unlocked cannot be
 * read while the phone is locked.
 */
export function fakeKeychain() {
  const rows = new Map<string, KeychainRow>();
  const faults = {
    locked: false,
    failSetIn: null as string | null,
    failDeleteIn: null as string | null,
    dropSetsIn: null as string | null,
    /** The Nth read in this service answers with what the keychain held when it was asked, but only once this opens. */
    stallRead: null as { service: string; number: number; until: Promise<void> } | null,
  };
  const calls = { setsIn: [] as string[], readsIn: {} as Record<string, number> };
  const address = (key: string, options?: SecureStoreOptions) =>
    `${options?.keychainService ?? DEFAULT_SERVICE}|${key}`;

  const store: SecureStoreLike = {
    async getItemAsync(key, options) {
      const service = options?.keychainService ?? DEFAULT_SERVICE;
      calls.readsIn[service] = (calls.readsIn[service] ?? 0) + 1;
      const row = rows.get(address(key, options));
      if (row && faults.locked && row.accessible === WHEN_UNLOCKED) throw new Error("item not available while locked");
      const answer = row ? row.value : null;
      const stall = faults.stallRead;
      if (stall && stall.service === service && stall.number === calls.readsIn[service]) await stall.until;
      return answer;
    },
    async setItemAsync(key, value, options) {
      const service = options?.keychainService ?? DEFAULT_SERVICE;
      calls.setsIn.push(service);
      if (faults.failSetIn === service) throw new Error("keychain write refused");
      if (faults.dropSetsIn === service) return;
      const existing = rows.get(address(key, options));
      rows.set(address(key, options), {
        value,
        accessible: existing ? existing.accessible : (options?.keychainAccessible ?? WHEN_UNLOCKED),
      });
    },
    async deleteItemAsync(key, options) {
      const service = options?.keychainService ?? DEFAULT_SERVICE;
      if (faults.failDeleteIn === service) throw new Error("keychain delete refused");
      rows.delete(address(key, options));
    },
  };
  return { store, rows, faults, calls };
}

export type Keychain = ReturnType<typeof fakeKeychain>;
