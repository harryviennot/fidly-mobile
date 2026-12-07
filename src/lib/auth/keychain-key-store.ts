/**
 * The per-item encryption keys of `createEncryptedStore`, kept in the iOS
 * keychain so a background task on a locked phone can read them: in their own
 * keychain service, readable after the first unlock and never restored onto
 * another phone from a backup.
 *
 * A keychain item's accessibility class cannot be changed by writing to it
 * again: expo-secure-store updates the value of an existing item and leaves its
 * class alone. A key found in the default service (readable only while the phone
 * is unlocked) is therefore copied to the after-first-unlock service, read back,
 * and only then deleted from the default one. At every moment at least one
 * intact copy exists, the key bytes never change, and a failed step leaves the
 * default copy in place to be tried again on the next launch. Reads never fail
 * because a copy did. Android has one key item per name and ignores the class,
 * so it is passed through untouched.
 */

import type { KeyStore } from "./encrypted-store";

/** The keychain service the keys live in on iOS, apart from the default service. */
export const AFTER_FIRST_UNLOCK_SERVICE = "stampeo-session-keys";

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

/** What a key protects. The key's own name carries an employee's id, so only this is ever logged. */
export type KeyKind = "session" | "identity" | "queue" | "other";

export function keyKindOf(key: string): KeyKind {
  const item = key.replace(/^secure_key_/, "");
  if (item.startsWith("sb-")) return "session";
  if (item.includes("offline-identity")) return "identity";
  if (item.includes("offline-scan-queue")) return "queue";
  return "other";
}

export interface KeychainKeyStoreDeps {
  secureStore: SecureStoreLike;
  /** `Platform.OS`. */
  platform: string;
  /** `SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`. */
  afterFirstUnlockThisDeviceOnly: number;
  /** Told about a copy that did not complete; never shown to the employee. */
  report?: (event: { kind: "move_failed"; keyKind: KeyKind; error: unknown }) => void;
}

export function createKeychainKeyStore({
  secureStore,
  platform,
  afterFirstUnlockThisDeviceOnly,
  report = (event) =>
    console.warn(
      "[keychain] could not copy a key to the after-first-unlock service:",
      event.keyKind,
      event.error instanceof Error ? event.error.message : "unknown error"
    ),
}: KeychainKeyStoreDeps): KeyStore {
  if (platform !== "ios") {
    return {
      getItemAsync: (key) => secureStore.getItemAsync(key),
      setItemAsync: (key, value) =>
        secureStore.setItemAsync(key, value, { keychainAccessible: afterFirstUnlockThisDeviceOnly }),
      deleteItemAsync: (key) => secureStore.deleteItemAsync(key),
    };
  }

  const afterFirstUnlock: SecureStoreOptions = {
    keychainService: AFTER_FIRST_UNLOCK_SERVICE,
    keychainAccessible: afterFirstUnlockThisDeviceOnly,
  };
  /** Keys already tried this launch, so a failing copy is retried next launch, not on every read. */
  const attempted = new Set<string>();
  const moving = new Map<string, Promise<void>>();

  async function move(key: string, value: string): Promise<void> {
    try {
      await secureStore.setItemAsync(key, value, afterFirstUnlock);
      if ((await secureStore.getItemAsync(key, afterFirstUnlock)) !== value) {
        throw new Error("the key read back from the after-first-unlock service differs");
      }
      await secureStore.deleteItemAsync(key);
    } catch (error) {
      try {
        report({ kind: "move_failed", keyKind: keyKindOf(key), error });
      } catch {
        // A broken reporter must not turn a harmless failed copy into a failed read.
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
      const copied = await secureStore.getItemAsync(key, afterFirstUnlock);
      if (copied !== null) return copied;
      const inDefault = await secureStore.getItemAsync(key);
      // Nothing in the default service may only mean a concurrent read finished
      // copying the key after the first look: the other service has it by now.
      if (inDefault === null) return secureStore.getItemAsync(key, afterFirstUnlock);
      await moveOnce(key, inDefault);
      return inDefault;
    },

    async setItemAsync(key, value) {
      await secureStore.setItemAsync(key, value, afterFirstUnlock);
      // A copy left in the default service would only be a second, stale truth.
      await secureStore.deleteItemAsync(key).catch(() => {});
    },

    async deleteItemAsync(key) {
      const results = await Promise.allSettled([
        secureStore.deleteItemAsync(key, afterFirstUnlock),
        secureStore.deleteItemAsync(key),
      ]);
      const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failed) throw failed.reason;
    },
  };
}
