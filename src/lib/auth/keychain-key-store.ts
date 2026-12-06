/**
 * The per-item encryption keys of `createEncryptedStore`, kept in the iOS
 * keychain "after first unlock" so a background task on a locked phone can read
 * them.
 *
 * A keychain item's accessibility class cannot be changed by writing to it
 * again: expo-secure-store updates the value of an existing item and leaves its
 * class alone. So keys live in their own keychain service. A key found in the
 * old service (default class) is copied to the new one, read back, and only
 * then deleted from the old one: at every moment at least one intact copy
 * exists, the key bytes never change, and a failed step leaves the old item in
 * place to be tried again on the next launch. Reads never fail because a move
 * did. Android has one key item per name and ignores the class, so it is passed
 * through untouched.
 */

import type { KeyStore } from "./encrypted-store";

/** Keychain service the after-first-unlock keys live in on iOS. */
export const SESSION_KEYCHAIN_SERVICE = "stampeo-session-keys";

export interface SecureStoreOptions {
  keychainService?: string;
  keychainAccessible?: number;
}

/** The part of expo-secure-store used here. */
export interface SecureStoreLike {
  getItemAsync: (key: string, options?: SecureStoreOptions) => Promise<string | null>;
  setItemAsync: (key: string, value: string, options?: SecureStoreOptions) => Promise<void>;
  deleteItemAsync: (key: string, options?: SecureStoreOptions) => Promise<void>;
}

export interface KeychainKeyStoreDeps {
  secureStore: SecureStoreLike;
  /** `Platform.OS`. */
  platform: string;
  /** `SecureStore.AFTER_FIRST_UNLOCK`. */
  afterFirstUnlock: number;
  /** Told about a move that did not complete; never shown to the employee. */
  report?: (event: { kind: "move_failed"; key: string; error: unknown }) => void;
}

export function createKeychainKeyStore({
  secureStore,
  platform,
  afterFirstUnlock,
  report = (event) => console.warn("[keychain] could not move the key to the after-first-unlock class", event),
}: KeychainKeyStoreDeps): KeyStore {
  if (platform !== "ios") {
    return {
      getItemAsync: (key) => secureStore.getItemAsync(key),
      setItemAsync: (key, value) => secureStore.setItemAsync(key, value, { keychainAccessible: afterFirstUnlock }),
      deleteItemAsync: (key) => secureStore.deleteItemAsync(key),
    };
  }

  const current: SecureStoreOptions = {
    keychainService: SESSION_KEYCHAIN_SERVICE,
    keychainAccessible: afterFirstUnlock,
  };
  /** Keys already tried this launch, so a failing move is retried next launch, not on every read. */
  const attempted = new Set<string>();
  const moving = new Map<string, Promise<void>>();

  async function move(key: string, value: string): Promise<void> {
    try {
      await secureStore.setItemAsync(key, value, current);
      if ((await secureStore.getItemAsync(key, current)) !== value) {
        throw new Error("the key read back from the new item differs");
      }
      await secureStore.deleteItemAsync(key);
    } catch (error) {
      try {
        report({ kind: "move_failed", key, error });
      } catch {
        // A broken reporter must not turn a harmless failed move into a failed read.
      }
    }
  }

  function moveOnce(key: string, value: string): Promise<void> {
    const running = moving.get(key);
    if (running) return running;
    if (attempted.has(key)) return Promise.resolve();
    attempted.add(key);
    const task = move(key, value).finally(() => moving.delete(key));
    moving.set(key, task);
    return task;
  }

  return {
    async getItemAsync(key) {
      await moving.get(key);
      const moved = await secureStore.getItemAsync(key, current);
      if (moved !== null) return moved;
      const legacy = await secureStore.getItemAsync(key);
      // Nothing in the old service may only mean a concurrent read finished
      // moving the key after the first look: the new service has it by now.
      if (legacy === null) return secureStore.getItemAsync(key, current);
      await moveOnce(key, legacy);
      return legacy;
    },

    async setItemAsync(key, value) {
      await secureStore.setItemAsync(key, value, current);
      // A copy left in the old service would only be a second, stale truth.
      await secureStore.deleteItemAsync(key).catch(() => {});
    },

    async deleteItemAsync(key) {
      const results = await Promise.allSettled([
        secureStore.deleteItemAsync(key, current),
        secureStore.deleteItemAsync(key),
      ]);
      const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failed) throw failed.reason;
    },
  };
}
