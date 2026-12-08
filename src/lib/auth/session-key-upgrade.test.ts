/**
 * What happens to a signed-in employee when the app's key handling changes
 * under them, from the exact state an installed build leaves: the key in the
 * default keychain service with the default class, the session encrypted with it
 * by the installed store.
 *
 * The real supabase-js client reads and writes the session through the current
 * store, over a fake iOS keychain and fake storage.
 */

import { afterEach, describe, expect, it } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createIdentityStore } from "../offline/identity/identity-store";
import { newScan, NOW } from "../offline/fake-phone";
import { createQueueStore } from "../offline/queue/queue-store";
import { createEncryptedStore, type StoreEvent } from "./encrypted-store";
import { fakeSupabase, memoryStorage, scannerClient, TEST_SUPABASE_URL } from "./fake-supabase";
import { AFTER_FIRST_UNLOCK_SERVICE, createKeychainKeyStore } from "./keychain-key-store";
import { createLegacyEncryptedStore } from "./legacy-store-fixture";
import { sessionStorageKey } from "./sign-out";
import {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  DEFAULT_SERVICE,
  fakeKeychain,
  nodeRandomBytes,
  nodeSha256,
  type Keychain,
} from "./store-test-support";

const SESSION_NAME = sessionStorageKey(TEST_SUPABASE_URL);
const keyRowName = (name: string) => `secure_key_${name}`;
const defaultRow = (keychain: Keychain, name = SESSION_NAME) => keychain.rows.get(`${DEFAULT_SERVICE}|${keyRowName(name)}`);
const movedRow = (keychain: Keychain, name = SESSION_NAME) =>
  keychain.rows.get(`${AFTER_FIRST_UNLOCK_SERVICE}|${keyRowName(name)}`);
/** The key's bytes without the mark that says its item was saved with the check. */
const keyBytesOf = (row: { value: string } | undefined) => row?.value.replace(/^v3:/, "");

const clients: SupabaseClient[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.auth.stopAutoRefresh()));
});

/** A build that keeps its key the way 2.3.x does: straight in the default service. */
function installedBuild(keychain: Keychain, data: ReturnType<typeof memoryStorage>) {
  return createLegacyEncryptedStore({ keys: keychain.store, data, randomBytes: nodeRandomBytes });
}

/** The current build on the same phone. Each call is one launch of the app. */
function currentBuild(keychain: Keychain, data: ReturnType<typeof memoryStorage>, platform = "ios") {
  const reports: StoreEvent[] = [];
  const store = createEncryptedStore({
    keys: createKeychainKeyStore({
      secureStore: keychain.store,
      platform,
      afterFirstUnlockThisDeviceOnly: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
      report: () => {},
    }),
    data,
    randomBytes: nodeRandomBytes,
    sha256: nodeSha256,
    report: (event) => reports.push(event),
  });
  return { store, reports };
}

/** An employee signed in on an installed build, with the app then closed. */
async function signedInOnInstalledBuild() {
  const keychain = fakeKeychain();
  const data = memoryStorage();
  const client = scannerClient(installedBuild(keychain, data), fakeSupabase());
  clients.push(client);
  await client.auth.signInWithPassword({ email: "employee@example.com", password: "x" });
  await client.auth.stopAutoRefresh();
  return { keychain, data };
}

async function launch(keychain: Keychain, data: ReturnType<typeof memoryStorage>) {
  const { store, reports } = currentBuild(keychain, data);
  const client = scannerClient(store, fakeSupabase());
  clients.push(client);
  const { data: restored } = await client.auth.getSession();
  await client.auth.stopAutoRefresh();
  return { store, reports, session: restored.session, client };
}

describe("an employee signed in on an installed build, when the app updates", () => {
  it("stays signed in, with the key copied once and the saved session untouched", async () => {
    const { keychain, data } = await signedInOnInstalledBuild();
    const keyBytes = defaultRow(keychain)!.value;
    const ciphertext = data.items.get(SESSION_NAME);
    expect(defaultRow(keychain)?.accessible).not.toBe(AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY);

    const first = await launch(keychain, data);
    const second = await launch(keychain, data);

    expect(first.session?.user.id).toBe("employee-1");
    expect(second.session?.user.id).toBe("employee-1");
    expect(movedRow(keychain)).toEqual({ value: keyBytes, accessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
    expect(defaultRow(keychain)).toBeUndefined();
    expect(data.items.get(SESSION_NAME)).toBe(ciphertext);
    expect(keychain.calls.setsIn.filter((service) => service === AFTER_FIRST_UNLOCK_SERVICE)).toHaveLength(1);
    expect([...first.reports, ...second.reports]).toEqual([]);
  });

  it("keeps the same key when the next refresh rewrites the session, and the rewritten session is checked", async () => {
    const { keychain, data } = await signedInOnInstalledBuild();
    const keyBytes = defaultRow(keychain)!.value;
    const { client } = await launch(keychain, data);

    await client.auth.refreshSession();
    await client.auth.stopAutoRefresh();
    const relaunched = await launch(keychain, data);

    expect(relaunched.session?.access_token).toBe("access-1");
    expect(data.items.get(SESSION_NAME)).toStartWith("v3:");
    // Same key bytes, now marked as an item that is only ever saved with the check.
    expect(movedRow(keychain)?.value).toBe(`v3:${keyBytes}`);
    expect(relaunched.reports).toEqual([]);
  });

  it("keeps the saved scans and the remembered identity readable across launches", async () => {
    const { keychain, data } = await signedInOnInstalledBuild();
    const { store: firstLaunch } = currentBuild(keychain, data);
    const queue = createQueueStore({ storage: firstLaunch });
    const identity = createIdentityStore({ storage: firstLaunch, now: () => NOW });
    await queue.enqueue(newScan({ userId: "employee-1", clientKey: "key-1" }));
    await identity.recordMemberships({ userId: "employee-1", email: "employee@example.com" }, [
      { id: "m1", user_id: "employee-1", business_id: "biz-1", role: "scanner" },
    ]);

    const { store: nextLaunch } = currentBuild(keychain, data);
    const scans = await createQueueStore({ storage: nextLaunch }).list("employee-1");
    const remembered = await createIdentityStore({ storage: nextLaunch, now: () => NOW }).load("employee-1");

    expect(scans.map((scan) => scan.clientKey)).toEqual(["key-1"]);
    expect(remembered?.memberships).toHaveLength(1);
    // And the session, whose key was copied by the same launches.
    expect((await launch(keychain, data)).session?.user.id).toBe("employee-1");
  });

  it("stays signed in when the key cannot be copied, keeps the key, and is copied on a later launch", async () => {
    const { keychain, data } = await signedInOnInstalledBuild();
    const keyBytes = defaultRow(keychain)!.value;
    keychain.faults.failSetIn = AFTER_FIRST_UNLOCK_SERVICE;

    const stuck = await launch(keychain, data);
    // A refresh writes the session while the key is still only in the default service.
    await stuck.client.auth.refreshSession();
    await stuck.client.auth.stopAutoRefresh();
    keychain.faults.failSetIn = null;
    const healed = await launch(keychain, data);

    expect(stuck.session?.user.id).toBe("employee-1");
    expect(healed.session?.user.id).toBe("employee-1");
    expect(movedRow(keychain)?.value).toBe(keyBytes);
    expect(defaultRow(keychain)).toBeUndefined();
    expect([...stuck.reports, ...healed.reports]).toEqual([]);
  });

  it("stays signed in on Android, where the key keeps its one item", async () => {
    const { keychain, data } = await signedInOnInstalledBuild();
    const keyBytes = defaultRow(keychain)!.value;
    const client = scannerClient(currentBuild(keychain, data, "android").store, fakeSupabase());
    clients.push(client);

    const { data: restored } = await client.auth.getSession();
    await client.auth.stopAutoRefresh();

    expect(restored.session?.user.id).toBe("employee-1");
    expect(defaultRow(keychain)?.value).toBe(keyBytes);
    expect(movedRow(keychain)).toBeUndefined();
  });
});

describe("a phone whose key is already in the after-first-unlock service from an earlier class", () => {
  it("stays signed in without another key being made or the class rewritten", async () => {
    const { keychain, data } = await signedInOnInstalledBuild();
    await launch(keychain, data);
    const row = movedRow(keychain)!;
    // The row was made with another class; opening again must not touch it.
    row.accessible = 0;

    const reopened = await launch(keychain, data);

    expect(reopened.session?.user.id).toBe("employee-1");
    expect(movedRow(keychain)).toEqual({ value: row.value, accessible: 0 });
    expect(reopened.reports).toEqual([]);
  });
});

describe("a phone that an installed build signed in again after the app had updated", () => {
  /**
   * The current build copies the key and deletes the default one; an installed
   * build then opens the same phone, finds no key in the default service, and
   * the employee signs in again there, which makes a different key; the current
   * build then opens it.
   */
  async function phoneWithTwoKeys() {
    const { keychain, data } = await signedInOnInstalledBuild();
    await launch(keychain, data);
    const copiedKey = movedRow(keychain)!.value;
    const installed = installedBuild(keychain, data);
    expect(await installed.getItem(SESSION_NAME)).toBeNull();
    const client = scannerClient(installed, fakeSupabase());
    clients.push(client);
    await client.auth.signInWithPassword({ email: "employee@example.com", password: "x" });
    await client.auth.stopAutoRefresh();
    expect(defaultRow(keychain)?.value).not.toBe(copiedKey);
    return { keychain, data, copiedKey };
  }

  it("opens as signed out, says so once, and never hands unreadable text to the auth client", async () => {
    const { keychain, data } = await phoneWithTwoKeys();

    const opened = await launch(keychain, data);

    expect(opened.session).toBeNull();
    expect(await opened.store.getItem(SESSION_NAME)).toBeNull();
    expect(opened.reports).toEqual([{ reason: "integrity", item: "session" }]);
  });

  it("lets the employee sign in again, and the session is then readable", async () => {
    const { keychain, data, copiedKey } = await phoneWithTwoKeys();
    const store = currentBuild(keychain, data).store;
    const client = scannerClient(store, fakeSupabase());
    clients.push(client);

    await client.auth.signInWithPassword({ email: "employee@example.com", password: "x" });
    await client.auth.stopAutoRefresh();
    const reopened = await launch(keychain, data);

    expect(reopened.session?.user.id).toBe("employee-1");
    expect(keyBytesOf(movedRow(keychain))).toBe(copiedKey);
    expect(reopened.reports).toEqual([]);
  });
});

describe("a session saved with the check, after the update", () => {
  it("is not taken back to a value without the check by someone who can write storage but not the keychain", async () => {
    const { keychain, data } = await signedInOnInstalledBuild();
    const { client } = await launch(keychain, data);
    await client.auth.refreshSession();
    await client.auth.stopAutoRefresh();
    expect((await launch(keychain, data)).session?.user.id).toBe("employee-1");

    // CTR is malleable: the same counter and ciphertext with a bit flipped, as a value without the check.
    const [counterHex, ciphertextHex] = data.items.get(SESSION_NAME)!.slice(3).split(":");
    const bytes = Buffer.from(ciphertextHex, "hex");
    bytes[2] ^= 0x01;
    data.items.set(SESSION_NAME, `v2:${counterHex}:${bytes.toString("hex")}`);

    const opened = await launch(keychain, data);

    expect(opened.session).toBeNull();
    expect(opened.reports).toEqual([{ reason: "downgrade", item: "session" }]);
  });
});
