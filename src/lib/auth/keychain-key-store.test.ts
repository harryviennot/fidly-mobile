import { describe, expect, it } from "bun:test";
import { randomBytes } from "node:crypto";

import { createEncryptedStore } from "./encrypted-store";
import { fakeSupabase, memoryStorage, scannerClient } from "./fake-supabase";
import {
  createKeychainKeyStore,
  SESSION_KEYCHAIN_SERVICE,
  type SecureStoreLike,
  type SecureStoreOptions,
} from "./keychain-key-store";

const AFTER_FIRST_UNLOCK = 0;
const WHEN_UNLOCKED = 5;
const DEFAULT_SERVICE = "app";

interface KeychainRow {
  value: string;
  accessible: number;
}

/**
 * The iOS keychain as expo-secure-store drives it: a row is addressed by
 * service and key, a write to an existing row replaces its value and leaves its
 * accessibility class alone, and an item readable only when unlocked cannot be
 * read while the phone is locked.
 */
function fakeKeychain() {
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

type Keychain = ReturnType<typeof fakeKeychain>;

const bytes = (n: number) => new Uint8Array(randomBytes(n));

/** The app as shipped before the change: keys in the default namespace and class. */
function installBeforeTheChange(keychain: Keychain, data = memoryStorage()) {
  const storage = createEncryptedStore({ keys: keychain.store, data, randomBytes: bytes });
  return { storage, data };
}

/** The app after the change, opened on the same phone. `platform` defaults to iOS. */
function openAfterTheChange(keychain: Keychain, data: ReturnType<typeof memoryStorage>, platform = "ios") {
  const keys = createKeychainKeyStore({
    secureStore: keychain.store,
    platform,
    afterFirstUnlock: AFTER_FIRST_UNLOCK,
    report: () => {},
  });
  return createEncryptedStore({ keys, data, randomBytes: bytes });
}

const SESSION = JSON.stringify({ access_token: "access-from-before", refresh_token: "refresh-from-before" });
const KEY = "sb-project-auth-token";
const keyItem = `secure_key_${KEY}`;
const newRow = (keychain: Keychain) => keychain.rows.get(`${SESSION_KEYCHAIN_SERVICE}|${keyItem}`);
const oldRow = (keychain: Keychain) => keychain.rows.get(`${DEFAULT_SERVICE}|${keyItem}`);

describe("an employee updating the app while signed in", () => {
  it("stays signed in: the key moves to the after-first-unlock class and the saved session is untouched", async () => {
    const keychain = fakeKeychain();
    const before = installBeforeTheChange(keychain);
    await before.storage.setItem(KEY, SESSION);
    const keyBytes = oldRow(keychain)!.value;
    const ciphertext = before.data.items.get(KEY);
    expect(oldRow(keychain)!.accessible).toBe(WHEN_UNLOCKED);

    const after = openAfterTheChange(keychain, before.data);

    expect(await after.getItem(KEY)).toBe(SESSION);
    expect(newRow(keychain)).toEqual({ value: keyBytes, accessible: AFTER_FIRST_UNLOCK });
    expect(oldRow(keychain)).toBeUndefined();
    expect(before.data.items.get(KEY)).toBe(ciphertext);
  });

  it("is still signed in through the auth client after the move", async () => {
    const keychain = fakeKeychain();
    const before = installBeforeTheChange(keychain);
    const signedInBefore = scannerClient(before.storage, fakeSupabase());
    await signedInBefore.auth.signInWithPassword({ email: "employee@example.com", password: "x" });
    await signedInBefore.auth.stopAutoRefresh();

    const after = openAfterTheChange(keychain, before.data);
    const relaunched = scannerClient(after, fakeSupabase());
    const { data } = await relaunched.auth.getSession();
    await relaunched.auth.stopAutoRefresh();

    expect(data.session?.user.id).toBe("employee-1");
    expect(data.session?.access_token).toBe("access-1");
    expect(newRow(keychain)?.accessible).toBe(AFTER_FIRST_UNLOCK);
  });

  it("can be read by a background run on a locked phone once the key has moved", async () => {
    const keychain = fakeKeychain();
    const before = installBeforeTheChange(keychain);
    await before.storage.setItem(KEY, SESSION);
    await openAfterTheChange(keychain, before.data).getItem(KEY);

    keychain.faults.locked = true;
    const backgroundRun = openAfterTheChange(keychain, before.data);

    expect(await backgroundRun.getItem(KEY)).toBe(SESSION);
  });
});

describe("a key move that does not complete", () => {
  it.each([
    ["the new item cannot be written", { failSetIn: SESSION_KEYCHAIN_SERVICE }],
    ["the new item is silently not stored", { dropSetsIn: SESSION_KEYCHAIN_SERVICE }],
  ] as const)("keeps the old key and the session when %s, and retries on the next launch", async (_why, fault) => {
    const keychain = fakeKeychain();
    const before = installBeforeTheChange(keychain);
    await before.storage.setItem(KEY, SESSION);
    const keyBytes = oldRow(keychain)!.value;
    Object.assign(keychain.faults, fault);

    // First launch of the new version: the employee is not signed out.
    expect(await openAfterTheChange(keychain, before.data).getItem(KEY)).toBe(SESSION);
    expect(oldRow(keychain)?.value).toBe(keyBytes);
    expect(newRow(keychain)).toBeUndefined();

    // Next launch, keychain healthy again.
    keychain.faults.failSetIn = null;
    keychain.faults.dropSetsIn = null;
    expect(await openAfterTheChange(keychain, before.data).getItem(KEY)).toBe(SESSION);
    expect(newRow(keychain)).toEqual({ value: keyBytes, accessible: AFTER_FIRST_UNLOCK });
    expect(oldRow(keychain)).toBeUndefined();
  });

  it("tries the move once per launch, not on every read", async () => {
    const keychain = fakeKeychain();
    const before = installBeforeTheChange(keychain);
    await before.storage.setItem(KEY, SESSION);
    keychain.faults.failSetIn = SESSION_KEYCHAIN_SERVICE;
    const after = openAfterTheChange(keychain, before.data);

    await after.getItem(KEY);
    await after.getItem(KEY);
    await after.getItem(KEY);

    expect(keychain.calls.setsIn.filter((service) => service === SESSION_KEYCHAIN_SERVICE)).toHaveLength(1);
  });

  it("keeps working when only the cleanup of the old item fails", async () => {
    const keychain = fakeKeychain();
    const before = installBeforeTheChange(keychain);
    await before.storage.setItem(KEY, SESSION);
    keychain.faults.failDeleteIn = DEFAULT_SERVICE;

    expect(await openAfterTheChange(keychain, before.data).getItem(KEY)).toBe(SESSION);
    expect(newRow(keychain)?.accessible).toBe(AFTER_FIRST_UNLOCK);
    expect(await openAfterTheChange(keychain, before.data).getItem(KEY)).toBe(SESSION);
  });
});

describe("two readers opening the app at the same moment", () => {
  it("both get the session while the key is being moved", async () => {
    const keychain = fakeKeychain();
    const before = installBeforeTheChange(keychain);
    await before.storage.setItem(KEY, SESSION);
    const after = openAfterTheChange(keychain, before.data);

    // The second reader asked the new service before the first had copied the
    // key there, and hears the answer only after the first has finished moving
    // it: by then the old item is gone and the new one is the only copy.
    let release: () => void = () => {};
    keychain.faults.stallRead = {
      service: SESSION_KEYCHAIN_SERVICE,
      number: 2,
      until: new Promise<void>((resolve) => {
        release = resolve;
      }),
    };
    const first = after.getItem(KEY);
    const second = after.getItem(KEY);
    expect(await first).toBe(SESSION);
    release();

    expect(await second).toBe(SESSION);
  });
});

describe("a phone with no earlier session", () => {
  it("keeps new keys in the after-first-unlock class, never in the old namespace", async () => {
    const keychain = fakeKeychain();
    const data = memoryStorage();
    const storage = openAfterTheChange(keychain, data);

    await storage.setItem("offline-scan-queue.v1.user-a", "[]");

    expect(keychain.rows.get(`${SESSION_KEYCHAIN_SERVICE}|secure_key_offline-scan-queue.v1.user-a`)?.accessible).toBe(
      AFTER_FIRST_UNLOCK
    );
    expect([...keychain.rows.keys()].some((address) => address.startsWith(`${DEFAULT_SERVICE}|`))).toBe(false);
    expect(await storage.getItem("offline-scan-queue.v1.user-a")).toBe("[]");
  });

  it("forgets the key everywhere on sign-out, even one that never moved", async () => {
    const keychain = fakeKeychain();
    const before = installBeforeTheChange(keychain);
    await before.storage.setItem(KEY, SESSION);
    keychain.faults.failSetIn = SESSION_KEYCHAIN_SERVICE;
    const after = openAfterTheChange(keychain, before.data);
    await after.getItem(KEY);

    await after.removeItem(KEY);

    expect(oldRow(keychain)).toBeUndefined();
    expect(newRow(keychain)).toBeUndefined();
    expect(await after.getItem(KEY)).toBeNull();
  });
});

describe("Android", () => {
  it("uses the one key item it always had and ignores the class", async () => {
    const keychain = fakeKeychain();
    const before = installBeforeTheChange(keychain);
    await before.storage.setItem(KEY, SESSION);
    const keyBytes = oldRow(keychain)!.value;

    const after = openAfterTheChange(keychain, before.data, "android");

    expect(await after.getItem(KEY)).toBe(SESSION);
    expect(oldRow(keychain)?.value).toBe(keyBytes);
    expect(newRow(keychain)).toBeUndefined();
    expect(keychain.calls.setsIn).toEqual([DEFAULT_SERVICE]);
  });
});
