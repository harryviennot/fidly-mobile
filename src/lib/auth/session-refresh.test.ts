import { describe, expect, it } from "bun:test";
import type { AuthError, Session } from "@supabase/supabase-js";

import { createSessionRefresher, type RefreshClient } from "./session-refresh";

const session = (token: string): Session => ({ access_token: token, user: { id: "employee-1" } }) as unknown as Session;
const answer = (token: string | null, error: AuthError | null = null) => ({
  data: { session: token ? session(token) : null },
  error,
});

/**
 * A client whose stored session the test controls: `getSession` returns it
 * (refreshing first when `expired`), `refreshSession` always rotates it. Each
 * call waits for `gate` so the test can start several callers at once.
 */
function fakeClient({ token = "t1", expired = false }: { token?: string | null; expired?: boolean } = {}) {
  const state = { token, expired, gate: Promise.resolve(), refreshes: 0, reads: 0 };
  const rotate = () => {
    state.refreshes += 1;
    state.token = `t${state.refreshes + 1}`;
    state.expired = false;
  };
  const client: RefreshClient = {
    auth: {
      getSession: async () => {
        state.reads += 1;
        await state.gate;
        if (state.token && state.expired) rotate();
        return answer(state.token) as never;
      },
      refreshSession: async () => {
        await state.gate;
        if (state.token) rotate();
        return answer(state.token) as never;
      },
    },
  };
  return { client, state };
}

describe("every part of the app that needs a fresh session", () => {
  it("shares one refresh when several ask at once", async () => {
    const { client, state } = fakeClient({ expired: true });
    const refresher = createSessionRefresher(client);

    const results = await Promise.all([refresher.refresh(), refresher.refresh(null), refresher.refresh("t1")]);

    expect(state.refreshes).toBe(1);
    expect(results.map((r) => r.data.session?.access_token)).toEqual(["t2", "t2", "t2"]);
  });

  it("does not refresh again for a request that was refused with a token someone has already replaced", async () => {
    const { client, state } = fakeClient({ token: "t2" });
    const refresher = createSessionRefresher(client);

    const result = await refresher.refresh("t1");

    expect(state.refreshes).toBe(0);
    expect(result.data.session?.access_token).toBe("t2");
  });

  it("refreshes once when the server refused the token the session still holds, however many requests were refused", async () => {
    const { client, state } = fakeClient({ token: "t1" });
    const refresher = createSessionRefresher(client);

    const results = await Promise.all([refresher.refresh("t1"), refresher.refresh("t1")]);

    expect(state.refreshes).toBe(1);
    expect(results.map((r) => r.data.session?.access_token)).toEqual(["t2", "t2"]);
  });

  it("does not rotate a second time after an expired session was brought up to date", async () => {
    const { client, state } = fakeClient({ token: "t1", expired: true });
    const refresher = createSessionRefresher(client);

    // The request that failed carried the expired token.
    await refresher.refresh("t1");

    expect(state.refreshes).toBe(1);
  });

  it("brings a session up for a request that went out with no token at all", async () => {
    const { client, state } = fakeClient({ token: "t1", expired: true });
    const refresher = createSessionRefresher(client);

    const result = await refresher.refresh(null);

    expect(state.refreshes).toBe(1);
    expect(result.data.session?.access_token).toBe("t2");
  });

  it("leaves an employee with no session without one, and does not force anything", async () => {
    const { client, state } = fakeClient({ token: null });
    const refresher = createSessionRefresher(client);

    const result = await refresher.refresh("t1");

    expect(state.refreshes).toBe(0);
    expect(result.data.session).toBeNull();
  });

  it("asks again once the last refresh is over", async () => {
    const { client, state } = fakeClient({ expired: true });
    const refresher = createSessionRefresher(client);
    await refresher.refresh();
    state.expired = true;

    await refresher.refresh();

    expect(state.refreshes).toBe(2);
  });
});

describe("knowing whether a real session exists", () => {
  it("is true once the session is up to date", async () => {
    const { client } = fakeClient({ expired: true });

    expect(await createSessionRefresher(client).ensureLiveSession()).toBe(true);
  });

  it("is false when there is no session to bring up", async () => {
    const { client } = fakeClient({ token: null });

    expect(await createSessionRefresher(client).ensureLiveSession()).toBe(false);
  });

  it("is false, rather than a wait without end, when the refresh does not answer in time", async () => {
    const { client, state } = fakeClient({ expired: true });
    state.gate = new Promise(() => {});

    expect(await createSessionRefresher(client).ensureLiveSession(20)).toBe(false);
  });
});
