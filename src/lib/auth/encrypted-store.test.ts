import { describe, expect, it } from "bun:test";
import { randomBytes } from "node:crypto";
import * as aesjs from "aes-js";

import { createEncryptedStore, type StoreEvent } from "./encrypted-store";
import { createLegacyEncryptedStore } from "./legacy-store-fixture";
import { nodeRandomBytes, nodeSha256 } from "./store-test-support";

const SESSION_KEY = "sb-project-auth-token";
const firstSession = JSON.stringify({ access_token: "access-1", refresh_token: "refresh-1" });
const refreshedSession = JSON.stringify({ access_token: "access-2", refresh_token: "refresh-2" });

/** SecureStore + AsyncStorage stand-ins; `failDataWrites` makes AsyncStorage throw. */
function phoneStorage() {
  const keyItems = new Map<string, string>();
  const dataItems = new Map<string, string>();
  const faults = {
    failDataWrites: false,
    keyWrites: 0,
    /** Key reads throw, as on a locked phone. */
    keyReadsThrow: false,
    /** Data reads throw. */
    dataReadsThrow: false,
    /** Key reads take a turn of the event loop, so two callers can overlap. */
    slowKeyReads: false,
    /** The first data write waits this long (ms) before landing. */
    firstDataWriteDelay: 0,
  };
  /** Every change to the key and data stores, in order. */
  const ops: string[] = [];
  const reports: StoreEvent[] = [];
  const keys = {
    getItemAsync: async (k: string) => {
      if (faults.keyReadsThrow) throw new Error("keychain not available");
      // The answer is what the keychain held when asked, delivered a turn later.
      const answer = keyItems.get(k) ?? null;
      if (faults.slowKeyReads) await new Promise((resolve) => setTimeout(resolve, 0));
      return answer;
    },
    setItemAsync: async (k: string, v: string) => {
      faults.keyWrites += 1;
      ops.push(`key set ${k}`);
      keyItems.set(k, v);
    },
    deleteItemAsync: async (k: string) => {
      ops.push(`key delete ${k}`);
      keyItems.delete(k);
    },
  };
  const data = {
    getItem: async (k: string) => {
      if (faults.dataReadsThrow) throw new Error("storage not available");
      return dataItems.get(k) ?? null;
    },
    setItem: async (k: string, v: string) => {
      if (faults.firstDataWriteDelay) {
        const delay = faults.firstDataWriteDelay;
        faults.firstDataWriteDelay = 0;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
      if (faults.failDataWrites) throw new Error("disk full");
      ops.push(`data set ${k}`);
      dataItems.set(k, v);
    },
    removeItem: async (k: string) => {
      ops.push(`data delete ${k}`);
      dataItems.delete(k);
    },
  };
  const store = createEncryptedStore({
    keys,
    data,
    randomBytes: nodeRandomBytes,
    sha256: nodeSha256,
    report: (event) => reports.push(event),
  });
  return { store, keyItems, dataItems, faults, ops, reports, keys, data };
}

describe("the scanner's encrypted session storage", () => {
  it("reads back the latest session after a refresh rewrites it", async () => {
    const { store } = phoneStorage();
    await store.setItem(SESSION_KEY, firstSession);
    await store.setItem(SESSION_KEY, refreshedSession);
    expect(await store.getItem(SESSION_KEY)).toBe(refreshedSession);
  });

  it("rewrites a session with a single data write, never touching the key", async () => {
    // One write is what makes a refresh safe to interrupt: there is no moment
    // where the key and the data disagree.
    const { store, faults } = phoneStorage();
    await store.setItem(SESSION_KEY, firstSession);
    const keyWritesAtSignIn = faults.keyWrites;

    await store.setItem(SESSION_KEY, refreshedSession);
    await store.setItem(SESSION_KEY, firstSession);

    expect(faults.keyWrites).toBe(keyWritesAtSignIn);
  });

  it("keeps the previous session readable when a refresh's write fails", async () => {
    const { store, faults } = phoneStorage();
    await store.setItem(SESSION_KEY, firstSession);

    faults.failDataWrites = true;
    await expect(store.setItem(SESSION_KEY, refreshedSession)).rejects.toThrow();

    expect(await store.getItem(SESSION_KEY)).toBe(firstSession);
  });

  it("never encrypts two writes with the same key and counter", async () => {
    // Same key, same plaintext: identical ciphertext would mean a reused
    // counter, which leaks the XOR of two sessions.
    const { store, dataItems } = phoneStorage();
    const ciphertext = () => dataItems.get(SESSION_KEY)!.split(":")[2];
    await store.setItem(SESSION_KEY, firstSession);
    const first = ciphertext();
    await store.setItem(SESSION_KEY, firstSession);
    expect(ciphertext()).not.toBe(first);
  });

  it.each([
    ["a cut-off value", (stored: string) => stored.slice(0, 7)],
    ["a value with no ciphertext", () => "v2:00ff"],
  ])("reads %s as no session rather than crashing", async (_case, damage) => {
    const { store, dataItems } = phoneStorage();
    await store.setItem(SESSION_KEY, firstSession);
    dataItems.set(SESSION_KEY, damage(dataItems.get(SESSION_KEY)!));
    expect(await store.getItem(SESSION_KEY)).toBeNull();
  });

  it("still reads a session saved by an installed build", async () => {
    // Installed builds wrote a key to SecureStore and the AES-CTR(counter 1)
    // ciphertext as bare hex to AsyncStorage.
    const { store, keyItems, dataItems } = phoneStorage();
    const key = new Uint8Array(randomBytes(32));
    const cipher = new aesjs.ModeOfOperation.ctr(key, new aesjs.Counter(1));
    keyItems.set(`secure_key_${SESSION_KEY}`, aesjs.utils.hex.fromBytes(key));
    dataItems.set(
      SESSION_KEY,
      aesjs.utils.hex.fromBytes(cipher.encrypt(aesjs.utils.utf8.toBytes(firstSession)))
    );

    expect(await store.getItem(SESSION_KEY)).toBe(firstSession);

    // ...and keeps working once the next refresh rewrites it.
    await store.setItem(SESSION_KEY, refreshedSession);
    expect(await store.getItem(SESSION_KEY)).toBe(refreshedSession);
  });

  it("forgets the session and its key on sign-out", async () => {
    const { store, keyItems, dataItems } = phoneStorage();
    await store.setItem(SESSION_KEY, firstSession);
    await store.removeItem(SESSION_KEY);
    expect(await store.getItem(SESSION_KEY)).toBeNull();
    expect(keyItems.size + dataItems.size).toBe(0);
  });
});

const QUEUE_KEY = "offline-scan-queue.v1.user-a";
const keyItemOf = (name: string) => `secure_key_${name}`;
const freshKey = () => aesjs.utils.hex.fromBytes(new Uint8Array(randomBytes(32)));

describe("a value that cannot be decrypted is never handed back as text", () => {
  it("reads a value saved under another key as nothing, says so once, and keeps what is stored", async () => {
    const { store, keyItems, dataItems, reports } = phoneStorage();
    await store.setItem(SESSION_KEY, firstSession);
    const stored = dataItems.get(SESSION_KEY);
    keyItems.set(keyItemOf(SESSION_KEY), freshKey());

    expect(await store.getItem(SESSION_KEY)).toBeNull();
    expect(await store.getItem(SESSION_KEY)).toBeNull();

    expect(reports).toEqual([{ reason: "integrity", item: "session" }]);
    expect(dataItems.get(SESSION_KEY)).toBe(stored);
  });

  it.each([
    ["written by an installed build (v2)", "v2"],
    ["written by the first builds (bare hex)", "v1"],
  ])("reads a value %s under another key as nothing too", async (_how, format) => {
    const { store, keyItems, dataItems, reports } = phoneStorage();
    const key = new Uint8Array(randomBytes(32));
    keyItems.set(keyItemOf(SESSION_KEY), aesjs.utils.hex.fromBytes(key));
    const plaintext = aesjs.utils.utf8.toBytes(firstSession);
    if (format === "v2") {
      const counter = new Uint8Array(randomBytes(16));
      const cipher = new aesjs.ModeOfOperation.ctr(key, new aesjs.Counter(counter));
      dataItems.set(
        SESSION_KEY,
        `v2:${aesjs.utils.hex.fromBytes(counter)}:${aesjs.utils.hex.fromBytes(cipher.encrypt(plaintext))}`
      );
    } else {
      const cipher = new aesjs.ModeOfOperation.ctr(key, new aesjs.Counter(1));
      dataItems.set(SESSION_KEY, aesjs.utils.hex.fromBytes(cipher.encrypt(plaintext)));
    }
    expect(await store.getItem(SESSION_KEY)).toBe(firstSession);

    keyItems.set(keyItemOf(SESSION_KEY), freshKey());

    expect(await store.getItem(SESSION_KEY)).toBeNull();
    expect(reports).toEqual([{ reason: "integrity", item: "session" }]);
  });

  it.each([
    ["a changed byte of the ciphertext", (v: string) => `${v.slice(0, v.indexOf(":", 3) + 2)}${v[v.indexOf(":", 3) + 2] === "0" ? "1" : "0"}${v.slice(v.indexOf(":", 3) + 3)}`],
    ["a changed byte of the check", (v: string) => `${v.slice(0, -1)}${v.endsWith("0") ? "1" : "0"}`],
    ["a value with its check cut off", (v: string) => v.slice(0, v.lastIndexOf(":"))],
  ])("reads %s as nothing", async (_what, damage) => {
    const { store, dataItems, reports } = phoneStorage();
    await store.setItem(SESSION_KEY, firstSession);
    dataItems.set(SESSION_KEY, damage(dataItems.get(SESSION_KEY)!));

    expect(await store.getItem(SESSION_KEY)).toBeNull();
    expect(reports).toHaveLength(1);
  });

  it("does not let a value saved for one item be read as another's", async () => {
    const { store, keyItems, dataItems } = phoneStorage();
    await store.setItem(SESSION_KEY, firstSession);
    // Same key, value copied across: only the item's own name makes it valid.
    keyItems.set(keyItemOf(QUEUE_KEY), keyItems.get(keyItemOf(SESSION_KEY))!);
    dataItems.set(QUEUE_KEY, dataItems.get(SESSION_KEY)!);

    expect(await store.getItem(QUEUE_KEY)).toBeNull();
  });

  it("reads a value as nothing, and says so, when the key is gone", async () => {
    const { store, keyItems, reports } = phoneStorage();
    await store.setItem(SESSION_KEY, firstSession);
    keyItems.delete(keyItemOf(SESSION_KEY));

    expect(await store.getItem(SESSION_KEY)).toBeNull();
    expect(reports).toEqual([{ reason: "key_missing", item: "session" }]);
  });

  it("never puts an item's name, which holds an employee id, in what it reports", async () => {
    const { store, keyItems, reports } = phoneStorage();
    await store.setItem(QUEUE_KEY, "[]");
    keyItems.set(keyItemOf(QUEUE_KEY), freshKey());

    await store.getItem(QUEUE_KEY);

    expect(reports).toEqual([{ reason: "integrity", item: "queue" }]);
    expect(JSON.stringify(reports)).not.toContain("user-a");
  });
});

describe("values saved before the check existed", () => {
  it("are still read, and are saved with the check from the next write on", async () => {
    const { store, keyItems, dataItems, reports } = phoneStorage();
    const legacy = createLegacyEncryptedStore({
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
        getItem: async (k) => dataItems.get(k) ?? null,
        setItem: async (k, v) => {
          dataItems.set(k, v);
        },
        removeItem: async (k) => {
          dataItems.delete(k);
        },
      },
      randomBytes: nodeRandomBytes,
    });
    await legacy.setItem(SESSION_KEY, firstSession);
    expect(dataItems.get(SESSION_KEY)).toStartWith("v2:");

    expect(await store.getItem(SESSION_KEY)).toBe(firstSession);
    await store.setItem(SESSION_KEY, refreshedSession);

    expect(dataItems.get(SESSION_KEY)).toStartWith("v3:");
    expect(await store.getItem(SESSION_KEY)).toBe(refreshedSession);
    expect(reports).toEqual([]);
  });
});

describe("a key is never made for a name that already has a value", () => {
  it("keeps a value whose key is gone aside, reports it, and then starts a new key for the name", async () => {
    const { store, keyItems, dataItems, ops, reports } = phoneStorage();
    await store.setItem(QUEUE_KEY, "[1]");
    const orphan = dataItems.get(QUEUE_KEY);
    keyItems.delete(keyItemOf(QUEUE_KEY));
    ops.length = 0;

    await store.setItem(QUEUE_KEY, "[2]");

    expect(await store.getItem(QUEUE_KEY)).toBe("[2]");
    expect(dataItems.get(`${QUEUE_KEY}.unreadable`)).toBe(orphan);
    expect(reports).toEqual([{ reason: "value_kept", item: "queue" }]);
    // The value is out of the way before the key exists, so at no moment does a
    // key sit next to a value it cannot open.
    expect(ops.indexOf(`data delete ${QUEUE_KEY}`)).toBeGreaterThan(-1);
    expect(ops.indexOf(`data delete ${QUEUE_KEY}`)).toBeLessThan(ops.indexOf(`key set ${keyItemOf(QUEUE_KEY)}`));
  });

  it("forgets the value kept aside when the employee signs out", async () => {
    const { store, keyItems, dataItems } = phoneStorage();
    await store.setItem(QUEUE_KEY, "[1]");
    keyItems.delete(keyItemOf(QUEUE_KEY));
    await store.setItem(QUEUE_KEY, "[2]");

    await store.removeItem(QUEUE_KEY);

    expect(dataItems.size + keyItems.size).toBe(0);
  });

  it("changes nothing when the key cannot be read, so a locked phone cannot lose a value", async () => {
    const { store, dataItems, faults, ops } = phoneStorage();
    await store.setItem(QUEUE_KEY, "[1]");
    const stored = dataItems.get(QUEUE_KEY);
    faults.keyReadsThrow = true;
    ops.length = 0;

    await expect(store.setItem(QUEUE_KEY, "[2]")).rejects.toThrow();

    expect(ops).toEqual([]);
    expect(dataItems.get(QUEUE_KEY)).toBe(stored);
  });

  it("changes nothing when the stored value cannot be read while the key is missing", async () => {
    const { store, keyItems, dataItems, faults, ops } = phoneStorage();
    await store.setItem(QUEUE_KEY, "[1]");
    keyItems.delete(keyItemOf(QUEUE_KEY));
    const stored = dataItems.get(QUEUE_KEY);
    faults.dataReadsThrow = true;
    ops.length = 0;

    await expect(store.setItem(QUEUE_KEY, "[2]")).rejects.toThrow();

    expect(ops).toEqual([]);
    expect(dataItems.get(QUEUE_KEY)).toBe(stored);
  });

  it("reuses the key made for a first write that failed, instead of making another", async () => {
    const { store, faults } = phoneStorage();
    faults.failDataWrites = true;
    await expect(store.setItem(QUEUE_KEY, "[1]")).rejects.toThrow();
    faults.failDataWrites = false;

    await store.setItem(QUEUE_KEY, "[1]");

    expect(faults.keyWrites).toBe(1);
    expect(await store.getItem(QUEUE_KEY)).toBe("[1]");
  });
});

describe("changes to one item that overlap", () => {
  it("make one key and keep one readable value when two first writes start together", async () => {
    const { store, faults } = phoneStorage();
    faults.slowKeyReads = true;

    await Promise.all([store.setItem(QUEUE_KEY, "[1]"), store.setItem(QUEUE_KEY, "[2]")]);

    expect(faults.keyWrites).toBe(1);
    expect(await store.getItem(QUEUE_KEY)).toBe("[2]");
  });

  it("leave the last write standing when a slow write is followed by a sign-out and a sign-in", async () => {
    const { store, faults, dataItems } = phoneStorage();
    await store.setItem(SESSION_KEY, firstSession);
    faults.firstDataWriteDelay = 30;

    const refresh = store.setItem(SESSION_KEY, refreshedSession);
    const signOut = store.removeItem(SESSION_KEY);
    const signIn = store.setItem(SESSION_KEY, firstSession);
    await Promise.all([refresh, signOut, signIn]);

    expect(await store.getItem(SESSION_KEY)).toBe(firstSession);
    expect(dataItems.get(`${SESSION_KEY}.unreadable`)).toBeUndefined();
  });
});
