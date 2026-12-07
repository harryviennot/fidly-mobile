/**
 * Opening the scanner ONLINE with a stored session whose access token has
 * expired, on a slow first launch: the employee must land on their shop, never
 * on an error screen and never on the "enter your team code" screen.
 *
 * The real supabase-js client runs against a fake server whose refresh is slow,
 * with the app's own request path (`requestWithAuthRetry`, the access token read
 * from the same tracker the headers use) in front of a fake API that refuses a
 * request without a valid token.
 */

import { afterEach, describe, expect, it } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { requestWithAuthRetry } from "../../api/fetchCore";
import type { Membership } from "../../types/api";
import { createIdentityStore } from "../offline/identity/identity-store";
import { loadMemberships, type Loaded } from "../offline/identity/load-with-cache";
import { subscribeToAuthState, trackAccessToken } from "./auth-listener";
import { fakeConditions, fakeSupabase, memoryStorage, scannerClient, type FakeConditions } from "./fake-supabase";
import { protectedLanding } from "../protected-landing";
import { createSessionController, type NetworkProbe } from "./offline-session";
import { appState, DAY, fakeNetwork, membership, ONLINE, settle, STORAGE_KEY, storedSession, until } from "./session-test-support";

const clients: SupabaseClient[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.auth.stopAutoRefresh()));
});

/** The shop-list endpoint: a request without a token the auth server issued is refused. */
function fakeApi(requests: { authorized: boolean; status: number }[]) {
  return async (url: string, init: RequestInit): Promise<Response> => {
    const header = new Headers(init.headers).get("Authorization") ?? "";
    const authorized = /^Bearer access-\d+$/.test(header);
    const status = url.includes("/memberships/user/") && authorized ? 200 : 401;
    requests.push({ authorized, status });
    return new Response(JSON.stringify(status === 200 ? [membership] : { detail: "Not authenticated" }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
}

async function launch({
  rememberedAgo = null,
  refreshDelayMs,
  patienceMs,
  connection = ONLINE,
}: {
  /** How long ago the phone last loaded the shop list online; null = never (first launch of this build). */
  rememberedAgo?: number | null;
  refreshDelayMs: number;
  patienceMs: number;
  /** What the phone claims about its connection, which the server being reachable does not depend on. */
  connection?: NetworkProbe;
}) {
  const conditions: FakeConditions = fakeConditions({ refreshDelayMs });
  const storage = memoryStorage();
  storage.items.set(STORAGE_KEY, storedSession("employee-1", -3600));
  const clock = { now: Date.now() };
  const identity = createIdentityStore({ storage: memoryStorage(), now: () => clock.now, report: () => {} });
  if (rememberedAgo !== null) {
    clock.now = Date.now() - rememberedAgo;
    await identity.recordMemberships({ userId: "employee-1", email: "employee@example.com" }, [membership]);
    clock.now = Date.now();
  }

  const client = scannerClient(storage, fakeSupabase({ conditions }));
  clients.push(client);
  // Registered before the app's listeners, as `lib/supabase.ts` does.
  const token = trackAccessToken(client);
  const app = appState();
  subscribeToAuthState(client, app.sink);
  const controller = createSessionController({
    client,
    sink: app.sink,
    storage,
    storageKey: STORAGE_KEY,
    identity,
    network: fakeNetwork(connection),
    now: () => Date.now(),
    offlineCapable: true,
    patienceMs,
  });

  const requests: { authorized: boolean; status: number }[] = [];
  const api = fakeApi(requests);
  const fetchShops = (userId: string) =>
    requestWithAuthRetry<Membership[]>(`/memberships/user/${userId}`, {}, {
      baseUrl: "https://api.test",
      fetchImpl: api,
      authHeaders: () => ({ ...(token.current() ? { Authorization: `Bearer ${token.current()}` } : {}) }),
      refreshSession: () => client.auth.refreshSession(),
      timeoutMs: 2000,
    });

  /** What the shop provider does each time the app shows a user it has not loaded for. */
  const loads: Loaded<Membership[]>[] = [];
  let loadedFor: string | null = null;
  const watch = setInterval(() => {
    const userId = app.effectiveId();
    if (!userId || loadedFor === userId) return;
    loadedFor = userId;
    void loadMemberships({
      userId,
      email: app.state.user?.email ?? app.state.offlineUser?.email,
      offline: app.isOfflineSession(),
      fetch: () => fetchShops(userId),
      identity,
    }).then((result) => loads.push(result));
  }, 2);

  controller.start();
  return { app, loads, requests, identity, stop: () => clearInterval(watch) };
}

describe("a slow online launch with an expired access token", () => {
  it.each<[string, NetworkProbe]>([
    ["a connection that is up", ONLINE],
    ["a connection whose reachability is not known yet", { isConnected: true, isInternetReachable: null }],
    // The reachability check can fail behind a filtering network while the
    // server is perfectly reachable.
    ["a reachability check that wrongly says no internet", { isConnected: true, isInternetReachable: false }],
  ])("lands on the employee's shop on the first launch of this build, with %s", async (_claim, connection) => {
    const { app, loads, requests, stop } = await launch({ refreshDelayMs: 400, patienceMs: 60, connection });

    // The app keeps its loading screen until the session answers: no welcome screen on the way.
    await settle(150);
    expect(app.state.loading).toBe(true);
    await until(() => loads.length > 0, "the shop list to load");
    stop();

    expect(loads[0]).toMatchObject({ ok: true, source: "network" });
    const shops = loads[0].ok ? loads[0].data : [];
    expect(shops.map((m) => m.business_id)).toEqual(["biz-1"]);
    // Never opened the remembered identity, and no request went out without a token.
    expect(app.state.offlineUser).toBeNull();
    expect(requests.every((request) => request.authorized)).toBe(true);
    // Not the error screen, not the team-code screen: the shop.
    expect(
      protectedLanding({
        signedIn: true,
        membershipsResolved: true,
        membershipsFailed: false,
        atGroupRoot: true,
        hasCurrentBusiness: true,
        membershipCount: shops.length,
      })
    ).toBe("/lobby");
  });

  it("shows the remembered shop while the refresh is slow, then the real list, as the same employee", async () => {
    const { app, loads, requests, stop } = await launch({ rememberedAgo: 2 * DAY, refreshDelayMs: 400, patienceMs: 60 });

    await until(() => loads.length > 0, "the shop list to load");
    expect(loads[0]).toMatchObject({ ok: true, source: "cache" });
    expect(app.isOfflineSession()).toBe(true);

    await until(() => app.state.offlineUser === null && !!app.state.session, "the refresh to finish");
    stop();

    expect(app.state.user?.id).toBe("employee-1");
    expect(app.state.seen.every((id) => id === "employee-1" || id === null)).toBe(true);
    // Nothing was ever sent without a token.
    expect(requests.every((request) => request.authorized)).toBe(true);
    await settle(20);
  });
});
