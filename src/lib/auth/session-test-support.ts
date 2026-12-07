/**
 * Shared doubles for the session tests: what `AuthProvider` holds in React
 * state, a controllable connection, polling helpers and a stored session.
 * Only the test files import it.
 */
import type { Session, User } from "@supabase/supabase-js";

import type { Membership } from "../../types/api";
import { TEST_SUPABASE_URL } from "./fake-supabase";
import type { NetworkProbe, NetworkWatch } from "./offline-session";
import { sessionStorageKey } from "./sign-out";

export const DAY = 24 * 60 * 60 * 1000;
export const STORAGE_KEY = sessionStorageKey(TEST_SUPABASE_URL);

export const membership: Membership = { id: "m1", user_id: "employee-1", business_id: "biz-1", role: "scanner" };
export const ONLINE: NetworkProbe = { isConnected: true, isInternetReachable: true };
export const OFFLINE: NetworkProbe = { isConnected: false, isInternetReachable: false };

/** What `AuthProvider` holds in React state, plus a record of who the app saw. */
export function appState() {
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

export function fakeNetwork(initial: NetworkProbe): NetworkWatch & { set(probe: NetworkProbe): void } {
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

export async function until(condition: () => boolean, what: string, timeoutMs = 3000) {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error(`still waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export async function untilAsync(check: () => Promise<boolean>, what: string, timeoutMs = 3000) {
  const started = Date.now();
  while (!(await check())) {
    if (Date.now() - started > timeoutMs) throw new Error(`still waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function storedSession(userId: string, expiresInSeconds: number) {
  return JSON.stringify({
    access_token: "access-from-yesterday",
    refresh_token: "refresh-from-yesterday",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + expiresInSeconds,
    user: { id: userId, aud: "authenticated", email: "employee@example.com" },
  });
}
