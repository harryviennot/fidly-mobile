/**
 * One refresh of the auth session at a time, shared by every part of the app
 * that needs a fresh token: the 401 retry of every API call, the session
 * controller when the connection returns, and anything that waits for a live
 * session before sending.
 *
 * A refresh token can be exchanged once. Two refreshes started from the same
 * stored session spend it twice, and the server refuses the second as a reused
 * token: supabase-js then removes the session and the employee is signed out.
 * Callers that arrive while a refresh runs wait for it instead of starting
 * their own, and a caller whose request was refused with a token the session
 * no longer holds does not refresh at all.
 */

import type { Session, AuthError } from "@supabase/supabase-js";

import { TIMED_OUT, withTimeout } from "../../utils/withTimeout";

export interface RefreshOutcome {
  data: { session: Session | null };
  error: AuthError | null;
}

/** The two supabase-js calls used here. */
export interface RefreshClient {
  auth: {
    /** Returns the stored session, refreshing it first when it is about to expire. */
    getSession: () => Promise<RefreshOutcome>;
    /** Exchanges the refresh token now. */
    refreshSession: () => Promise<RefreshOutcome>;
  };
}

/** How long `ensureLiveSession` waits by default. */
const LIVE_SESSION_PATIENCE_MS = 15_000;

export function createSessionRefresher(client: RefreshClient) {
  let inflight: Promise<RefreshOutcome> | null = null;

  /** Joins the refresh in progress, or starts `start`. */
  function shared(start: () => Promise<RefreshOutcome>): Promise<RefreshOutcome> {
    if (inflight) return inflight;
    const run = start().finally(() => {
      if (inflight === run) inflight = null;
    });
    inflight = run;
    return run;
  }

  return {
    /**
     * Brings the session up to date and answers with it.
     *
     * `rejectedToken` is the access token a server just refused (null when the
     * request went out with none). A session already on another token is
     * returned as it is. One still on that token is refreshed even though the
     * token looks valid, once, however many requests were refused with it.
     */
    async refresh(rejectedToken?: string | null): Promise<RefreshOutcome> {
      const current = await shared(() => client.auth.getSession());
      const token = current.data.session?.access_token;
      if (rejectedToken === undefined || !token || token !== rejectedToken) return current;
      return shared(() => client.auth.refreshSession());
    },

    /**
     * True once the app holds a session whose token the server can accept. It
     * refreshes first if it must, and gives up after `patienceMs`: with no
     * connection a refresh keeps retrying for about 30 seconds.
     */
    async ensureLiveSession(patienceMs: number = LIVE_SESSION_PATIENCE_MS): Promise<boolean> {
      const outcome = await withTimeout(
        shared(() => client.auth.getSession()).catch(() => null),
        patienceMs
      );
      return outcome !== TIMED_OUT && !!outcome?.data.session;
    },
  };
}

export type SessionRefresher = ReturnType<typeof createSessionRefresher>;
