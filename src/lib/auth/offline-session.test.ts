import { afterEach, describe, expect, it } from "bun:test";
import {
  AuthRetryableFetchError,
  type AuthChangeEvent,
  type Session,
  type SupabaseClient,
  type User,
} from "@supabase/supabase-js";

import type { Membership } from "../../types/api";
import { createIdentityStore } from "../offline/identity-store";
import { subscribeToAuthState } from "./auth-listener";
import {
  fakeConditions,
  fakeSupabase,
  memoryStorage,
  scannerClient,
  TEST_SUPABASE_URL,
  type FakeConditions,
} from "./fake-supabase";
import {
  createSessionController,
  type NetworkProbe,
  type NetworkWatch,
  type SessionController,
} from "./offline-session";
import { sessionStorageKey } from "./sign-out";

const DAY = 24 * 60 * 60 * 1000;
const STORAGE_KEY = sessionStorageKey(TEST_SUPABASE_URL);

const membership: Membership = { id: "m1", user_id: "employee-1", business_id: "biz-1", role: "scanner" };
const ONLINE: NetworkProbe = { isConnected: true, isInternetReachable: true };
const OFFLINE: NetworkProbe = { isConnected: false, isInternetReachable: false };

/** What `AuthProvider` holds in React state, plus a record of who the app saw. */
function appState() {
  const state = {
    session: null as Session | null,
    user: null as User | null,
    loading: true,
    offlineUser: null as User | null,
    /** The signed-in user id at every change: null means the app showed the welcome screen. */
    seen: [] as (string | null)[],
  };
  const effectiveId = () => state.user?.id ?? state.offlineUser?.id ?? null;
  const note = () => state.seen.push(effectiveId());
  const sink = {
    setSession: (session: Session | null) => {
      state.session = session;
      note();
    },
    setUser: (user: User | null) => {
      state.user = user;
      note();
    },
    setLoading: (loading: boolean) => {
      state.loading = loading;
    },
    setOfflineUser: (user: User | null) => {
      state.offlineUser = user;
      note();
    },
  };
  return { state, sink, effectiveId, isOfflineSession: () => !state.user && !!state.offlineUser };
}

function fakeNetwork(initial: NetworkProbe): NetworkWatch & { set(probe: NetworkProbe): void } {
  let current = initial;
  const listeners = new Set<(probe: NetworkProbe) => void>();
  return {
    fetch: async () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(probe) {
      current = probe;
      [...listeners].forEach((listener) => listener(probe));
    },
  };
}

async function until(condition: () => boolean, what: string, timeoutMs = 3000) {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error(`still waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function untilAsync(check: () => Promise<boolean>, what: string, timeoutMs = 3000) {
  const started = Date.now();
  while (!(await check())) {
    if (Date.now() - started > timeoutMs) throw new Error(`still waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function storedSession(userId: string, expiresInSeconds: number) {
  return JSON.stringify({
    access_token: "access-from-yesterday",
    refresh_token: "refresh-from-yesterday",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + expiresInSeconds,
    user: { id: userId, aud: "authenticated", email: "employee@example.com" },
  });
}

interface PhoneOptions {
  /** Age of what the phone remembered, or null when it remembered nothing. */
  rememberedAgo?: number | null;
  /** Shops remembered. */
  shops?: Membership[];
  /** Seconds until the stored access token expires (negative: already expired). */
  tokenExpiresIn?: number;
  network?: NetworkProbe;
  rememberedUser?: string;
  storedUser?: string;
}

const clients: SupabaseClient[] = [];
const conditionsInUse: FakeConditions[] = [];

afterEach(async () => {
  // Let any background refresh loop of a finished test reach the (fake) server and end.
  conditionsInUse.splice(0).forEach((conditions) => {
    conditions.offline = false;
  });
  await Promise.all(clients.splice(0).map((client) => client.auth.stopAutoRefresh()));
});

/** A phone with a real supabase-js client, a stored session and whatever the app remembered. */
async function openApp(options: PhoneOptions = {}) {
  const {
    rememberedAgo = 2 * DAY,
    shops = [membership],
    tokenExpiresIn = -3600,
    network = OFFLINE,
    rememberedUser = "employee-1",
    storedUser = "employee-1",
  } = options;

  const conditions = fakeConditions({ offline: !network.isConnected });
  conditionsInUse.push(conditions);
  const storage = memoryStorage();
  storage.items.set(STORAGE_KEY, storedSession(storedUser, tokenExpiresIn));

  const clock = { now: Date.now() };
  const identity = createIdentityStore({ storage: memoryStorage(), now: () => clock.now, report: () => {} });
  if (rememberedAgo !== null) {
    clock.now = Date.now() - rememberedAgo;
    await identity.recordMemberships({ userId: rememberedUser, email: "employee@example.com" }, shops);
    clock.now = Date.now();
  }

  const client = scannerClient(storage, fakeSupabase({ conditions }));
  clients.push(client);
  const app = appState();
  subscribeToAuthState(client, app.sink);
  const net = fakeNetwork(network);
  const controller = createSessionController({
    client,
    sink: app.sink,
    storage,
    storageKey: STORAGE_KEY,
    identity,
    network: net,
    now: () => Date.now(),
    offline: true,
  });
  controller.start();
  return { app, storage, identity, conditions, net, controller, client };
}

describe("opening the scanner with no connection", () => {
  it("goes straight to the shops of an employee who was online two days ago, whatever the access token", async () => {
    const started = Date.now();
    const { app, storage } = await openApp({ rememberedAgo: 2 * DAY, tokenExpiresIn: -3600 });

    await until(() => !app.state.loading, "the app to stop loading");

    expect(Date.now() - started).toBeLessThan(1000);
    expect(app.isOfflineSession()).toBe(true);
    expect(app.state.offlineUser?.id).toBe("employee-1");
    expect(app.state.offlineUser?.email).toBe("employee@example.com");
    // The employee is still signed in: nothing deleted the stored session.
    expect(storage.items.has(STORAGE_KEY)).toBe(true);
  });

  it("shows the welcome screen at once, and keeps the stored session, when what the phone remembers is 8 days old", async () => {
    const { app, storage } = await openApp({ rememberedAgo: 8 * DAY });

    await until(() => !app.state.loading, "the app to stop loading");

    expect(app.effectiveId()).toBeNull();
    expect(app.isOfflineSession()).toBe(false);
    expect(storage.items.has(STORAGE_KEY)).toBe(true);
  });

  it.each<[string, PhoneOptions]>([
    ["nothing remembered", { rememberedAgo: null }],
    ["a shop list that is empty", { shops: [] }],
    ["another employee's identity", { rememberedUser: "employee-2" }],
  ])("shows the welcome screen when the phone has %s", async (_what, options) => {
    const { app } = await openApp(options);

    await until(() => !app.state.loading, "the app to stop loading");

    expect(app.effectiveId()).toBeNull();
  });

  it("uses the real session, not the remembered one, while the access token is still good", async () => {
    const { app } = await openApp({ tokenExpiresIn: 1800 });

    await until(() => !app.state.loading, "the app to stop loading");

    expect(app.state.user?.id).toBe("employee-1");
    expect(app.state.offlineUser).toBeNull();
    expect(app.isOfflineSession()).toBe(false);
  });
});

describe("the connection comes back during the offline session", () => {
  it("leaves the offline session without the employee noticing, as the same user", async () => {
    const { app, conditions, net } = await openApp();
    await until(() => app.isOfflineSession(), "the offline session");

    conditions.offline = false;
    net.set(ONLINE);
    await until(() => !!app.state.session, "the refreshed session");
    await until(() => app.state.offlineUser === null, "the offline session to end");

    expect(app.state.session?.access_token).toBe("access-1");
    expect(app.state.user?.id).toBe("employee-1");
    expect(app.isOfflineSession()).toBe(false);
    // Never the welcome screen on the way.
    expect(app.state.seen.every((id) => id === "employee-1")).toBe(true);
  });

  it("signs out when the server refuses the refresh token, and forgets what it remembered", async () => {
    const { app, conditions, net, storage, identity } = await openApp();
    await until(() => app.isOfflineSession(), "the offline session");

    conditions.refreshRefused = true;
    conditions.offline = false;
    net.set(ONLINE);
    await until(() => app.effectiveId() === null, "the employee to be signed out");

    expect(storage.items.has(STORAGE_KEY)).toBe(false);
    await untilAsync(async () => (await identity.load("employee-1")) === null, "the remembered identity to go");
  });

  it("stays in the offline session while the refresh keeps failing for network reasons, and keeps the stored session", async () => {
    const { app, net, storage, identity } = await openApp();
    await until(() => app.isOfflineSession(), "the offline session");

    // The phone says it is online again, but nothing gets through.
    net.set(ONLINE);
    await settle(700);

    expect(app.isOfflineSession()).toBe(true);
    expect(storage.items.has(STORAGE_KEY)).toBe(true);
    expect(await identity.load("employee-1")).not.toBeNull();
  });
});

/** A client that never answers the restore unless the test says so, to drive the other signals. */
function stubClient(restore: () => Promise<unknown>) {
  const calls = { getSession: 0 };
  const listeners: ((event: AuthChangeEvent, session: Session | null) => unknown)[] = [];
  const client = {
    auth: {
      getSession: () => {
        calls.getSession += 1;
        return restore();
      },
      onAuthStateChange: (listener: (event: AuthChangeEvent, session: Session | null) => unknown) => {
        listeners.push(listener);
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
  } as unknown as SupabaseClient;
  return { client, calls, emit: (event: AuthChangeEvent, session: Session | null) => listeners.map((l) => l(event, session)) };
}

async function openWithStub(
  restore: () => Promise<unknown>,
  { network = ONLINE, patienceMs = 40, offline = true } = {}
) {
  const storage = memoryStorage();
  storage.items.set(STORAGE_KEY, storedSession("employee-1", -3600));
  const identity = createIdentityStore({ storage: memoryStorage(), now: () => Date.now() - DAY, report: () => {} });
  await identity.recordMemberships({ userId: "employee-1", email: "employee@example.com" }, [membership]);
  const app = appState();
  const net = fakeNetwork(network);
  const stub = stubClient(restore);
  const controller: SessionController = createSessionController({
    client: stub.client,
    sink: app.sink,
    storage,
    storageKey: STORAGE_KEY,
    identity,
    network: net,
    now: () => Date.now(),
    offline,
    patienceMs,
  });
  controller.start();
  return { app, net, identity, controller, ...stub };
}

describe("a connection that looks fine but answers nothing", () => {
  it("falls back to the offline session when the session restore has not answered in time", async () => {
    const { app } = await openWithStub(() => new Promise(() => {}));

    expect(app.isOfflineSession()).toBe(false);
    await until(() => app.isOfflineSession(), "the offline session after the wait");
  });

  it("falls back at once when the restore fails with a network error", async () => {
    const { app } = await openWithStub(
      async () => ({ data: { session: null }, error: new AuthRetryableFetchError("fetch failed", 0) }),
      { patienceMs: 10_000 }
    );

    await until(() => app.isOfflineSession(), "the offline session");
  });

  it("does not use the offline session when the restore answers with a session in time", async () => {
    const session = { access_token: "fresh", user: { id: "employee-1" } } as unknown as Session;
    const { app } = await openWithStub(async () => ({ data: { session }, error: null }), { patienceMs: 60 });

    await settle(120);

    expect(app.state.session).toBe(session);
    expect(app.state.offlineUser).toBeNull();
  });

  it("does not use the offline session when the server answers that there is no session", async () => {
    const { app } = await openWithStub(async () => ({ data: { session: null }, error: null }), { patienceMs: 60 });

    await settle(120);

    expect(app.state.offlineUser).toBeNull();
  });

  it("is switched off on web", async () => {
    const { app } = await openWithStub(() => new Promise(() => {}), { network: OFFLINE, offline: false });

    await settle(120);

    expect(app.state.offlineUser).toBeNull();
  });
});

describe("what ends the offline session", () => {
  it("ignores the empty session supabase-js reports when its refresh gave up on the network", async () => {
    const { app, emit } = await openWithStub(() => new Promise(() => {}), { network: OFFLINE });
    await until(() => app.isOfflineSession(), "the offline session");

    emit("INITIAL_SESSION", null);

    expect(app.isOfflineSession()).toBe(true);
  });

  it("ends on a sign-out and forgets the employee", async () => {
    const { app, emit, identity } = await openWithStub(() => new Promise(() => {}), { network: OFFLINE });
    await until(() => app.isOfflineSession(), "the offline session");

    emit("SIGNED_OUT", null);

    expect(app.isOfflineSession()).toBe(false);
    await until(() => app.effectiveId() === null, "the app to show nobody");
    await untilAsync(async () => (await identity.load("employee-1")) === null, "the remembered identity to go");
  });

  it("ends when a real session arrives", async () => {
    const { app, emit } = await openWithStub(() => new Promise(() => {}), { network: OFFLINE });
    await until(() => app.isOfflineSession(), "the offline session");

    emit("TOKEN_REFRESHED", { access_token: "fresh", user: { id: "employee-1" } } as unknown as Session);

    expect(app.state.offlineUser).toBeNull();
  });

  it("is ended by the employee signing out, who is then forgotten", async () => {
    const { app, controller, identity } = await openWithStub(() => new Promise(() => {}), { network: OFFLINE });
    await until(() => app.isOfflineSession(), "the offline session");

    controller.forgetEmployee("employee-1");

    expect(app.state.offlineUser).toBeNull();
    await until(() => app.effectiveId() === null, "the app to show nobody");
    await untilAsync(async () => (await identity.load("employee-1")) === null, "the remembered identity to go");
  });

  it("reacts to auth events without waiting on anything", async () => {
    const { emit } = await openWithStub(() => new Promise(() => {}), { network: OFFLINE });

    const answers = emit("SIGNED_OUT", null);

    // A listener that returns a promise would make supabase-js wait on it
    // while it holds the auth lock.
    expect(answers.every((answer) => answer === undefined)).toBe(true);
  });
});

describe("the connection returning", () => {
  it("asks supabase-js to refresh once, however many times the connection flaps", async () => {
    let finish: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    let answers = 0;
    const { app, net, calls } = await openWithStub(
      () => {
        answers += 1;
        // The restore at launch never answers; a later refresh is answered by the test.
        return answers === 1 ? new Promise(() => {}) : pending;
      },
      { network: OFFLINE }
    );
    await until(() => app.isOfflineSession(), "the offline session");
    const before = calls.getSession;

    net.set(ONLINE);
    net.set(OFFLINE);
    net.set(ONLINE);
    expect(calls.getSession - before).toBe(1);

    finish({ data: { session: null }, error: new AuthRetryableFetchError("fetch failed", 0) });
    await settle(10);
    net.set(OFFLINE);
    net.set(ONLINE);
    expect(calls.getSession - before).toBe(2);
  });

  it("does not ask while the phone is still offline", async () => {
    const { app, net, calls } = await openWithStub(() => new Promise(() => {}), { network: OFFLINE });
    await until(() => app.isOfflineSession(), "the offline session");
    const before = calls.getSession;

    net.set(OFFLINE);

    expect(calls.getSession).toBe(before);
  });
});
