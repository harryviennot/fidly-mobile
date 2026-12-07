import { describe, expect, it } from "bun:test";
import { randomBytes } from "node:crypto";

import { createEncryptedStore } from "./encrypted-store";
import { fakeSupabase, memoryStorage, scannerClient } from "./fake-supabase";
import {
  AFTER_FIRST_UNLOCK_SERVICE,
  createKeychainKeyStore,
  type KeychainKeyStoreDeps,
  type SecureStoreLike,
  type SecureStoreOptions,
} from "./keychain-key-store";

const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 1;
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

/** Keys kept the default way: in the default service, readable only while the phone is unlocked. */
function installWithDefaultKeys(keychain: Keychain, data = memoryStorage()) {
  const storage = createEncryptedStore({ keys: keychain.store, data, randomBytes: bytes });
  return { storage, data };
}

/** The encrypted store as the app builds it on the same phone. `platform` defaults to iOS. */
function openWithAfterFirstUnlockKeys(
  keychain: Keychain,
  data: ReturnType<typeof memoryStorage>,
  platform = "ios",
  report: KeychainKeyStoreDeps["report"] = () => {}
) {
  const keys = createKeychainKeyStore({
    secureStore: keychain.store,
    platform,
    afterFirstUnlockThisDeviceOnly: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    report,
  });
  return createEncryptedStore({ keys, data, randomBytes: bytes });
}

const SESSION = JSON.stringify({ access_token: "access-from-before", refresh_token: "refresh-from-before" });
const KEY = "sb-project-auth-token";
const keyItem = `secure_key_${KEY}`;
const afterFirstUnlockRow = (keychain: Keychain) => keychain.rows.get(`${AFTER_FIRST_UNLOCK_SERVICE}|${keyItem}`);
const defaultRow = (keychain: Keychain) => keychain.rows.get(`${DEFAULT_SERVICE}|${keyItem}`);

describe("a signed-in employee whose key is in the default service", () => {
  it("stays signed in: the key is copied to the after-first-unlock service and the saved session is untouched", async () => {
    const keychain = fakeKeychain();
    const before = installWithDefaultKeys(keychain);
    await before.storage.setItem(KEY, SESSION);
    const keyBytes = defaultRow(keychain)!.value;
    const ciphertext = before.data.items.get(KEY);
    expect(defaultRow(keychain)!.accessible).toBe(WHEN_UNLOCKED);

    const after = openWithAfterFirstUnlockKeys(keychain, before.data);

    expect(await after.getItem(KEY)).toBe(SESSION);
    expect(afterFirstUnlockRow(keychain)).toEqual({ value: keyBytes, accessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
    expect(defaultRow(keychain)).toBeUndefined();
    expect(before.data.items.get(KEY)).toBe(ciphertext);
  });

  it("is still signed in through the auth client after the copy", async () => {
    const keychain = fakeKeychain();
    const before = installWithDefaultKeys(keychain);
    const signedInBefore = scannerClient(before.storage, fakeSupabase());
    await signedInBefore.auth.signInWithPassword({ email: "employee@example.com", password: "x" });
    await signedInBefore.auth.stopAutoRefresh();

    const after = openWithAfterFirstUnlockKeys(keychain, before.data);
    const relaunched = scannerClient(after, fakeSupabase());
    const { data } = await relaunched.auth.getSession();
    await relaunched.auth.stopAutoRefresh();

    expect(data.session?.user.id).toBe("employee-1");
    expect(data.session?.access_token).toBe("access-1");
    expect(afterFirstUnlockRow(keychain)?.accessible).toBe(AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY);
  });

  it("can be read by a background run on a locked phone once the key is in the after-first-unlock service", async () => {
    const keychain = fakeKeychain();
    const before = installWithDefaultKeys(keychain);
    await before.storage.setItem(KEY, SESSION);
    await openWithAfterFirstUnlockKeys(keychain, before.data).getItem(KEY);

    keychain.faults.locked = true;
    const backgroundRun = openWithAfterFirstUnlockKeys(keychain, before.data);

    expect(await backgroundRun.getItem(KEY)).toBe(SESSION);
  });
});

describe("a key that cannot be copied to the after-first-unlock service", () => {
  it.each([
    ["the item cannot be written", { failSetIn: AFTER_FIRST_UNLOCK_SERVICE }],
    ["the item is silently not stored", { dropSetsIn: AFTER_FIRST_UNLOCK_SERVICE }],
  ] as const)("keeps the key in the default service and the session readable when %s, and tries again on the next launch", async (_why, fault) => {
    const keychain = fakeKeychain();
    const before = installWithDefaultKeys(keychain);
    await before.storage.setItem(KEY, SESSION);
    const keyBytes = defaultRow(keychain)!.value;
    Object.assign(keychain.faults, fault);

    // First launch: the employee is not signed out.
    expect(await openWithAfterFirstUnlockKeys(keychain, before.data).getItem(KEY)).toBe(SESSION);
    expect(defaultRow(keychain)?.value).toBe(keyBytes);
    expect(afterFirstUnlockRow(keychain)).toBeUndefined();

    // Next launch, keychain healthy again.
    keychain.faults.failSetIn = null;
    keychain.faults.dropSetsIn = null;
    expect(await openWithAfterFirstUnlockKeys(keychain, before.data).getItem(KEY)).toBe(SESSION);
    expect(afterFirstUnlockRow(keychain)).toEqual({ value: keyBytes, accessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
    expect(defaultRow(keychain)).toBeUndefined();
  });

  it("tries the move once per launch, not on every read", async () => {
    const keychain = fakeKeychain();
    const before = installWithDefaultKeys(keychain);
    await before.storage.setItem(KEY, SESSION);
    keychain.faults.failSetIn = AFTER_FIRST_UNLOCK_SERVICE;
    const after = openWithAfterFirstUnlockKeys(keychain, before.data);

    await after.getItem(KEY);
    await after.getItem(KEY);
    await after.getItem(KEY);

    expect(keychain.calls.setsIn.filter((service) => service === AFTER_FIRST_UNLOCK_SERVICE)).toHaveLength(1);
  });

  it("keeps working when only the removal of the default service's copy fails", async () => {
    const keychain = fakeKeychain();
    const before = installWithDefaultKeys(keychain);
    await before.storage.setItem(KEY, SESSION);
    keychain.faults.failDeleteIn = DEFAULT_SERVICE;

    expect(await openWithAfterFirstUnlockKeys(keychain, before.data).getItem(KEY)).toBe(SESSION);
    expect(afterFirstUnlockRow(keychain)?.accessible).toBe(AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY);
    expect(await openWithAfterFirstUnlockKeys(keychain, before.data).getItem(KEY)).toBe(SESSION);
  });
});

describe("two readers opening the app at the same moment", () => {
  it("both get the session while the key is being copied", async () => {
    const keychain = fakeKeychain();
    const before = installWithDefaultKeys(keychain);
    await before.storage.setItem(KEY, SESSION);
    const after = openWithAfterFirstUnlockKeys(keychain, before.data);

    // The second reader asked the after-first-unlock service before the first
    // had copied the key there, and hears the answer only after the first has
    // finished: by then the default service no longer has it and the
    // after-first-unlock service holds the only copy.
    let release: () => void = () => {};
    keychain.faults.stallRead = {
      service: AFTER_FIRST_UNLOCK_SERVICE,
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

describe("a phone with no key yet", () => {
  it("keeps new keys in the after-first-unlock service, never in the default one", async () => {
    const keychain = fakeKeychain();
    const data = memoryStorage();
    const storage = openWithAfterFirstUnlockKeys(keychain, data);

    await storage.setItem("offline-scan-queue.v1.user-a", "[]");

    expect(keychain.rows.get(`${AFTER_FIRST_UNLOCK_SERVICE}|secure_key_offline-scan-queue.v1.user-a`)?.accessible).toBe(
      AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY
    );
    expect([...keychain.rows.keys()].some((address) => address.startsWith(`${DEFAULT_SERVICE}|`))).toBe(false);
    expect(await storage.getItem("offline-scan-queue.v1.user-a")).toBe("[]");
  });

  it("forgets the key in both services on sign-out, even one that was never copied", async () => {
    const keychain = fakeKeychain();
    const before = installWithDefaultKeys(keychain);
    await before.storage.setItem(KEY, SESSION);
    keychain.faults.failSetIn = AFTER_FIRST_UNLOCK_SERVICE;
    const after = openWithAfterFirstUnlockKeys(keychain, before.data);
    await after.getItem(KEY);

    await after.removeItem(KEY);

    expect(defaultRow(keychain)).toBeUndefined();
    expect(afterFirstUnlockRow(keychain)).toBeUndefined();
    expect(await after.getItem(KEY)).toBeNull();
  });
});

describe("telling what went wrong with a copy", () => {
  it.each([
    ["sb-project-auth-token", "session"],
    ["sb-project-auth-token-code-verifier", "session"],
    ["offline-identity.v1.user-123", "identity"],
    ["offline-scan-queue.v1.user-123", "queue"],
    ["something-else.user-123", "other"],
  ])("names the kind of key (%s is %s), never the key itself", async (itemKey, keyKind) => {
    const keychain = fakeKeychain();
    const before = installWithDefaultKeys(keychain);
    await before.storage.setItem(itemKey, "value");
    keychain.faults.failSetIn = AFTER_FIRST_UNLOCK_SERVICE;
    const reports: unknown[] = [];

    await openWithAfterFirstUnlockKeys(keychain, before.data, "ios", (event) => reports.push(event)).getItem(itemKey);

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ kind: "move_failed", keyKind });
    expect(JSON.stringify(reports[0])).not.toContain("user-123");
  });

  it("writes nothing to the log that names the key when no reporter is given", async () => {
    const keychain = fakeKeychain();
    const before = installWithDefaultKeys(keychain);
    await before.storage.setItem("offline-scan-queue.v1.user-123", "value");
    keychain.faults.failSetIn = AFTER_FIRST_UNLOCK_SERVICE;
    const logged: unknown[][] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => {
      logged.push(args);
    };

    try {
      const keys = createKeychainKeyStore({
        secureStore: keychain.store,
        platform: "ios",
        afterFirstUnlockThisDeviceOnly: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
      });
      await createEncryptedStore({ keys, data: before.data, randomBytes: bytes }).getItem("offline-scan-queue.v1.user-123");
    } finally {
      console.warn = warn;
    }

    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).not.toContain("user-123");
  });
});

describe("Android", () => {
  it("keeps using the default service and ignores the class", async () => {
    const keychain = fakeKeychain();
    const before = installWithDefaultKeys(keychain);
    await before.storage.setItem(KEY, SESSION);
    const keyBytes = defaultRow(keychain)!.value;

    const after = openWithAfterFirstUnlockKeys(keychain, before.data, "android");

    expect(await after.getItem(KEY)).toBe(SESSION);
    expect(defaultRow(keychain)?.value).toBe(keyBytes);
    expect(afterFirstUnlockRow(keychain)).toBeUndefined();
    expect(keychain.calls.setsIn).toEqual([DEFAULT_SERVICE]);
  });
});
