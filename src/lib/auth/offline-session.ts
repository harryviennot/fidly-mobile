/**
 * Starting the app and keeping its session when there is no connection.
 *
 * supabase-js answers a restore with an expired access token by retrying the
 * refresh for about 30 seconds, and keeps the stored session when the failure
 * is the network. Waiting that out shows an employee at a counter a spinner,
 * then the welcome screen, with the refresh token still stored and valid. This
 * controller restores the session and, in parallel, decides whether to open the
 * app on the identity the phone remembered (see `decideLaunch`).
 *
 * The app is in an "offline session" when `sink.setOfflineUser` holds a user:
 * the remembered employee, with the same id the online user has, and no
 * supabase session. It ends when supabase-js delivers a session (the refresh
 * worked) or a sign-out (the server refused the refresh token, or the employee
 * left). It is never ended, and the stored session never deleted, because a
 * refresh failed for network reasons.
 *
 * Every auth listener here is synchronous: supabase-js waits on listeners while
 * it holds its auth lock, so a Supabase call awaited in one would wait on that
 * same lock. Anything async runs outside the listener.
 */

import {
  isAuthRetryableFetchError,
  type AuthChangeEvent,
  type Session,
  type SupabaseClient,
  type User,
} from "@supabase/supabase-js";

import { TIMED_OUT, withTimeout } from "../../utils/withTimeout";
import { decideLaunch, type OfflineIdentityCache } from "../offline/identity/identity-cache";
import type { IdentityStore } from "../offline/identity/identity-store";
import type { RefreshOutcome } from "./session-refresh";

/** What the phone can tell about its connection. `null` is unknown. */
export interface NetworkProbe {
  isConnected: boolean | null;
  isInternetReachable: boolean | null;
}

export interface NetworkWatch {
  fetch(): Promise<NetworkProbe>;
  subscribe(listener: (probe: NetworkProbe) => void): () => void;
}

/** No network interface, or one with no internet behind it. Unknown is not offline. */
export function isOffline(probe: NetworkProbe): boolean {
  return probe.isConnected === false || probe.isInternetReachable === false;
}

/** How long a restore may run on a connection that claims to be up before the offline session opens. */
export const RESTORE_PATIENCE_MS = 5000;
const NETWORK_PROBE_TIMEOUT_MS = 2000;
const REFRESH_NUDGE_TIMEOUT_MS = 15_000;
/** supabase-js refreshes a token that expires within this margin. */
const EXPIRY_MARGIN_MS = 90_000;

export interface StoredSession {
  userId: string;
  /** Epoch ms the access token expires, or null when the stored session does not say. */
  expiresAtMs: number | null;
}

/** The parts of the stored session text the launch decision needs. */
export function readStoredSession(raw: string | null): StoredSession | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const v = value as { user?: { id?: unknown }; refresh_token?: unknown; expires_at?: unknown } | null;
  const userId = v?.user?.id;
  if (typeof userId !== "string" || !userId) return null;
  if (typeof v?.refresh_token !== "string" || !v.refresh_token) return null;
  return { userId, expiresAtMs: typeof v.expires_at === "number" ? v.expires_at * 1000 : null };
}

/** The employee as the rest of the app sees them online: same id, same address. */
function rememberedUser(cache: OfflineIdentityCache): User {
  return {
    id: cache.userId,
    aud: "authenticated",
    role: "authenticated",
    email: cache.email ?? undefined,
    app_metadata: {},
    user_metadata: {},
    created_at: new Date(cache.lastOnlineAt).toISOString(),
  };
}

export interface SessionSink {
  setSession: (session: Session | null) => void;
  setUser: (user: User | null) => void;
  setLoading: (loading: boolean) => void;
  /** The remembered employee while the app is in an offline session, otherwise null. */
  setOfflineUser: (user: User | null) => void;
}

export interface SessionControllerDeps {
  client: SupabaseClient;
  sink: SessionSink;
  /** The raw auth storage supabase-js uses (reads the stored session). */
  storage: { getItem: (key: string) => Promise<string | null> };
  storageKey: string;
  identity: Pick<IdentityStore, "load" | "clear">;
  network: NetworkWatch;
  now: () => number;
  /** False on web, where there is no offline session. */
  offlineCapable: boolean;
  patienceMs?: number;
  /**
   * Reads the session, refreshing it when it must. The app passes the shared
   * refresh so that this and every other caller refresh once; defaults to
   * supabase-js's own `getSession`.
   */
  ensureSession?: () => Promise<RefreshOutcome>;
  /**
   * The server ended the session (the refresh token was refused) or the
   * employee signed out. Called synchronously from the auth listener, so it
   * starts work and returns.
   */
  onSignedOut?: (userId: string | null) => void;
}

export interface SessionController {
  start(): void;
  stop(): void;
  /** The employee signed out: ends any offline session and forgets what the phone remembered. */
  forgetEmployee(userId: string | null | undefined): void;
}

type RestoreOutcome = "session" | "network_error" | "none";

export function createSessionController({
  client,
  sink,
  storage,
  storageKey,
  identity,
  network,
  now,
  offlineCapable,
  patienceMs = RESTORE_PATIENCE_MS,
  ensureSession = () => client.auth.getSession(),
  onSignedOut,
}: SessionControllerDeps): SessionController {
  let stopped = false;
  let inOfflineSession = false;
  /** A session or a sign-out already arrived, so there is nothing left to fall back from. */
  let settled = false;
  let nudging = false;
  /** supabase-js can announce one sign-out more than once; the app is told once per session. */
  let signedOutReported = false;
  let lastUserId: string | null = null;
  let unsubscribeAuth: (() => void) | null = null;
  let unwatchNetwork: (() => void) | null = null;

  function forget(userId: string | null) {
    if (userId) void identity.clear(userId).catch(() => {});
  }

  function leave() {
    unwatchNetwork?.();
    unwatchNetwork = null;
    if (!inOfflineSession) return;
    inOfflineSession = false;
    sink.setOfflineUser(null);
  }

  // Synchronous on purpose: see the header.
  function onAuthEvent(event: AuthChangeEvent, session: Session | null): void {
    if (session) {
      settled = true;
      signedOutReported = false;
      lastUserId = session.user?.id ?? lastUserId;
      leave();
    } else if (event === "SIGNED_OUT") {
      settled = true;
      leave();
      forget(lastUserId);
      if (signedOutReported) return;
      signedOutReported = true;
      try {
        onSignedOut?.(lastUserId);
      } catch {
        // The listener returns to supabase-js whatever the callback does.
      }
    }
  }

  function restore(): Promise<RestoreOutcome> {
    return ensureSession()
      .then(({ data: { session }, error }): RestoreOutcome => {
        console.log(
          `[Auth] initial session: hasSession=${!!session}, expiresAt=${session?.expires_at ? new Date(session.expires_at * 1000).toISOString() : "none"}`
        );
        sink.setSession(session);
        sink.setUser(session?.user ?? null);
        sink.setLoading(false);
        if (session) return "session";
        return error && isAuthRetryableFetchError(error) ? "network_error" : "none";
      })
      .catch((err): RestoreOutcome => {
        console.error("[Auth] error getting session:", err);
        sink.setLoading(false);
        return "none";
      });
  }

  /** Asks for the session again once the connection is back; it is refreshed if it must be. */
  function nudgeRefresh() {
    if (!inOfflineSession || nudging) return;
    nudging = true;
    void withTimeout(Promise.resolve(ensureSession()), REFRESH_NUDGE_TIMEOUT_MS)
      .catch(() => {})
      .finally(() => {
        nudging = false;
      });
  }

  function enter(cache: OfflineIdentityCache) {
    if (stopped || inOfflineSession || settled) return;
    inOfflineSession = true;
    lastUserId = cache.userId;
    sink.setOfflineUser(rememberedUser(cache));
    sink.setLoading(false);
    unwatchNetwork = network.subscribe((probe) => {
      if (!isOffline(probe)) nudgeRefresh();
    });
  }

  async function probeNetwork(): Promise<NetworkProbe> {
    const unknown: NetworkProbe = { isConnected: null, isInternetReachable: null };
    try {
      const probe = await withTimeout(network.fetch(), NETWORK_PROBE_TIMEOUT_MS);
      return probe === TIMED_OUT ? unknown : probe;
    } catch {
      return unknown;
    }
  }

  async function decideOffline(restored: Promise<RestoreOutcome>) {
    const stored = readStoredSession(await storage.getItem(storageKey));
    if (!stored) return;
    lastUserId = stored.userId;

    // A token that is still good is restored at once, online or not.
    const needsRefresh = stored.expiresAtMs === null || stored.expiresAtMs - now() < EXPIRY_MARGIN_MS;
    if (!needsRefresh) return;

    const cache = await identity.load(stored.userId);
    const usable =
      cache && cache.memberships.length > 0
        ? decideLaunch({ cache, hasStoredSession: true, sessionUserId: stored.userId, now: now() }) === "offline_session"
        : false;

    const probe = await probeNetwork();
    if (isOffline(probe)) {
      if (usable && cache) enter(cache);
      // Nothing to open and no network interface to refresh with: the welcome
      // screen, now. The stored session stays, and signs the employee in if the
      // network returns. A reachability check saying "no internet" over a live
      // interface is not trusted this far: it can be wrong, and the welcome
      // screen would then show while the refresh is still succeeding.
      else if (probe.isConnected === false && !stopped) sink.setLoading(false);
      return;
    }

    if (!usable || !cache) return;
    // The connection claims to be up: give the refresh a short chance, then stop waiting.
    const outcome = await withTimeout(restored, patienceMs);
    if (outcome === "session" || outcome === "none") return;
    enter(cache);
  }

  return {
    start() {
      const {
        data: { subscription },
      } = client.auth.onAuthStateChange(onAuthEvent);
      unsubscribeAuth = () => subscription.unsubscribe();
      const restored = restore();
      if (offlineCapable) {
        void decideOffline(restored).catch((err) => {
          console.warn("[Auth] offline launch decision failed; waiting for the session restore", err);
        });
      }
    },

    stop() {
      stopped = true;
      unsubscribeAuth?.();
      unwatchNetwork?.();
    },

    forgetEmployee(userId) {
      leave();
      forget(userId ?? lastUserId);
    },
  };
}
