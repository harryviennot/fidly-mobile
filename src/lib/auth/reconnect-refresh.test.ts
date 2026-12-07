/**
 * The connection returns while the app is in an offline session with a scan
 * waiting. The queue's first send goes out with no token and is refused, the
 * session controller asks for a refresh because the connection is back, and
 * supabase-js is still retrying the refresh it started at launch: all of them
 * must end in ONE refresh, so that no refresh token is spent twice, the scan is
 * sent, and the employee is still signed in.
 *
 * The real supabase-js client runs against a fake server that rotates refresh
 * tokens and refuses one it already exchanged.
 */

import { afterEach, describe, expect, it } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { requestWithAuthRetry } from "../../api/fetchCore";
import { createIdentityStore } from "../offline/identity/identity-store";
import { subscribeToAuthState, trackAccessToken } from "./auth-listener";
import { fakeConditions, fakeSupabase, memoryStorage, scannerClient } from "./fake-supabase";
import { createSessionController } from "./offline-session";
import { createSessionRefresher } from "./session-refresh";
import { appState, DAY, fakeNetwork, membership, OFFLINE, ONLINE, STORAGE_KEY, storedSession, until } from "./session-test-support";

const clients: SupabaseClient[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.auth.stopAutoRefresh()));
});

/** The stamp route: accepts a scan only with a token the auth server issued, once per client key. */
function fakeStampApi() {
  const accepted: string[] = [];
  const refused: number[] = [];
  const fetchImpl = async (_url: string, init: RequestInit): Promise<Response> => {
    const authorized = /^Bearer access-\d+$/.test(new Headers(init.headers).get("Authorization") ?? "");
    if (!authorized) {
      refused.push(401);
      return new Response(JSON.stringify({ detail: "Not authenticated" }), { status: 401 });
    }
    const { client_key } = JSON.parse(String(init.body));
    if (!accepted.includes(client_key)) accepted.push(client_key);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return { fetchImpl, accepted, refused };
}

async function offlineSessionWithAScanWaiting() {
  const conditions = fakeConditions({ offline: true });
  const storage = memoryStorage();
  storage.items.set(STORAGE_KEY, storedSession("employee-1", -3600));
  const identity = createIdentityStore({ storage: memoryStorage(), now: () => Date.now() - 2 * DAY, report: () => {} });
  await identity.recordMemberships({ userId: "employee-1", email: "employee@example.com" }, [membership]);

  const client = scannerClient(storage, fakeSupabase({ conditions }));
  clients.push(client);
  const token = trackAccessToken(client);
  const refresher = createSessionRefresher(client);
  const app = appState();
  subscribeToAuthState(client, app.sink);
  const net = fakeNetwork(OFFLINE);
  const controller = createSessionController({
    client,
    sink: app.sink,
    storage,
    storageKey: STORAGE_KEY,
    identity,
    network: net,
    now: () => Date.now(),
    offlineCapable: true,
    ensureSession: () => refresher.refresh(),
    onSignedOut: () => {},
  });
  controller.start();
  await until(() => app.isOfflineSession(), "the offline session");

  const api = fakeStampApi();
  /** What the queue's send does for the scan that waited. */
  const sendScan = () =>
    requestWithAuthRetry("/stamps/biz-1/card-1", { method: "POST", body: JSON.stringify({ client_key: "key-1" }) }, {
      baseUrl: "https://api.test",
      fetchImpl: api.fetchImpl,
      authHeaders: () => ({ ...(token.current() ? { Authorization: `Bearer ${token.current()}` } : {}) }),
      refreshSession: (rejectedToken) => refresher.refresh(rejectedToken),
      timeoutMs: 4000,
      refreshTimeoutMs: 4000,
    });

  const reconnect = () => {
    conditions.offline = false;
    net.set(ONLINE);
  };
  return { app, conditions, identity, refresher, api, sendScan, reconnect, storage };
}

describe("the connection returns in an offline session with a scan waiting", () => {
  it("refreshes the session once, sends the scan, and keeps the employee signed in with their identity", async () => {
    const { app, conditions, identity, api, sendScan, reconnect, storage } = await offlineSessionWithAScanWaiting();

    // The queue sends the moment the connection is back, with no token yet.
    reconnect();
    await sendScan();
    await until(() => !!app.state.session && app.state.offlineUser === null, "the real session");

    expect(conditions.refreshRequests).toBe(1);
    expect(api.accepted).toEqual(["key-1"]);
    expect(app.state.user?.id).toBe("employee-1");
    expect(app.state.seen.every((id) => id === "employee-1")).toBe(true);
    expect(storage.items.has(STORAGE_KEY)).toBe(true);
    expect(await identity.load("employee-1")).not.toBeNull();
  });

  it("never sends a scan without a token when the sender waits for a live session", async () => {
    const { conditions, refresher, api, sendScan, reconnect } = await offlineSessionWithAScanWaiting();

    reconnect();
    expect(await refresher.ensureLiveSession(4000)).toBe(true);
    await sendScan();

    expect(api.refused).toEqual([]);
    expect(api.accepted).toEqual(["key-1"]);
    expect(conditions.refreshRequests).toBe(1);
  });
});
