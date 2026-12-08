import { describe, expect, it } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { protectedLanding } from "../lib/protected-landing";
import {
  MEMBERSHIPS_REFRESH_MS,
  createSelectionOwner,
  isMembershipsResolved,
  shouldRefreshMemberships,
} from "./business-selection";

/** The user id on each render after mount, and whether that render drops the stored shop. */
function forgetsOn(mountedWith: string | undefined, renders: (string | undefined)[]) {
  const owner = createSelectionOwner(mountedWith);
  return renders.map((userId) => owner.userIs(userId));
}

describe("when the scanner forgets the shop an employee picked", () => {
  it.each([
    // Mount, then auth restores the session: the shop survives the relaunch.
    ["a cold start that restores the session", undefined, [undefined, "employee-1"], [false, false]],
    ["re-renders for the same employee", "employee-1", ["employee-1", "employee-1"], [false, false]],
    ["the employee signing out", "employee-1", [undefined], [true]],
    // Signing out drops the shop once; the next person starts fresh.
    ["one employee leaving and another signing in", "employee-1", [undefined, "employee-2"], [true, false]],
    ["a different employee replacing a live session", "employee-1", ["employee-2"], [true]],
    // A session that died while the app was closed: nobody at launch, then B.
    // B keeps the stored id, which only applies if B is on that shop too.
    ["a cold start with a dead session, then someone signing in", undefined, [undefined, "employee-2"], [false, false]],
  ] as const)("%s", (_case, mountedWith, renders, expected) => {
    expect(forgetsOn(mountedWith, [...renders])).toEqual([...expected]);
  });
});

describe("when the shop list counts as answered", () => {
  const retryingAfterFailure = { userId: "employee-1", resolvedFor: "employee-1", loading: true, membershipCount: 0 };

  it.each([
    ["before the first answer", { userId: "employee-1", resolvedFor: null, loading: true, membershipCount: 0 }, false],
    ["after an answer", { userId: "employee-1", resolvedFor: "employee-1", loading: false, membershipCount: 1 }, true],
    ["after an answer that failed", { userId: "employee-1", resolvedFor: "employee-1", loading: false, membershipCount: 0 }, true],
    ["while a failed list is being asked for again", retryingAfterFailure, false],
    ["while a list the employee already has is refreshed", { userId: "employee-1", resolvedFor: "employee-1", loading: true, membershipCount: 2 }, true],
    ["for the previous employee's answer", { userId: "employee-2", resolvedFor: "employee-1", loading: false, membershipCount: 1 }, false],
    ["with nobody signed in", { userId: undefined, resolvedFor: "employee-1", loading: false, membershipCount: 1 }, false],
  ] as const)("%s", (_when, input, expected) => {
    expect(isMembershipsResolved(input)).toBe(expected);
  });

  it("keeps an employee off the team-code screen while Retry asks for the shops again", () => {
    // The state right after tapping Retry on the shop picker's error screen: the
    // list is still empty, the error was just cleared, and a request is in flight.
    const destination = protectedLanding({
      signedIn: true,
      membershipsResolved: isMembershipsResolved(retryingAfterFailure),
      membershipsFailed: false,
      atGroupRoot: false,
      hasCurrentBusiness: false,
      membershipCount: 0,
    });

    expect(destination).toBeNull();
  });

  it("still sends someone with no shops to the team-code screen once the answer is in", () => {
    const destination = protectedLanding({
      signedIn: true,
      membershipsResolved: isMembershipsResolved({ ...retryingAfterFailure, loading: false }),
      membershipsFailed: false,
      atGroupRoot: false,
      hasCurrentBusiness: false,
      membershipCount: 0,
    });

    expect(destination).toBe("/join");
  });
});

describe("when the shop list is refreshed as the app comes back to the foreground", () => {
  const MINUTE = 60_000;
  const NOW = Date.parse("2026-12-10T12:00:00.000Z");
  const input = (lastLoadedAt: number | null, lastAttemptAt: number | null, online = true) => ({
    now: NOW,
    lastLoadedAt,
    lastAttemptAt,
    online,
  });

  it.each([
    ["nothing was ever loaded", input(null, null), true],
    ["the last load is 6 minutes old", input(NOW - 6 * MINUTE, NOW - 6 * MINUTE), true],
    ["the last load is exactly 5 minutes old", input(NOW - 5 * MINUTE, NOW - 5 * MINUTE), true],
    ["the last load is 4 minutes old", input(NOW - 4 * MINUTE, NOW - 4 * MINUTE), false],
    // A failed try counts as a try: a server that is down is not asked at every foreground.
    ["the load is old but a try failed a minute ago", input(NOW - 60 * MINUTE, NOW - MINUTE), false],
    ["the load is old and the last failed try was 5 minutes ago", input(NOW - 60 * MINUTE, NOW - 5 * MINUTE), true],
    ["nothing loaded and a try is still running", input(null, NOW - 30_000), false],
    // A clock set back puts the last load in the future, which proves nothing.
    ["the clock went back since the last load", input(NOW + 10 * MINUTE, NOW + 10 * MINUTE), true],
  ] as const)("asks again when %s: %s", (_when, state, expected) => {
    expect(shouldRefreshMemberships(state)).toBe(expected);
  });

  it.each([
    ["never loaded", input(null, null, false)],
    ["loaded long ago", input(NOW - 60 * MINUTE, NOW - 60 * MINUTE, false)],
  ])("never asks while the phone is offline (%s)", (_when, state) => {
    expect(shouldRefreshMemberships(state)).toBe(false);
  });

  it("waits five minutes", () => {
    expect(MEMBERSHIPS_REFRESH_MS).toBe(5 * MINUTE);
  });
});

describe("the business provider", () => {
  it("reports whether the shop list is answered through that rule", () => {
    const source = readFileSync(join(import.meta.dir, "business-context.tsx"), "utf8");

    expect(source).toMatch(/membershipsResolved:\s*isMembershipsResolved\(/);
  });
});

describe("the business provider's refresh on foreground", () => {
  const source = readFileSync(join(import.meta.dir, "business-context.tsx"), "utf8");
  const effect = source.slice(source.indexOf("AppState.addEventListener"), source.indexOf("AppState.addEventListener") + 900);

  it("listens for the app becoming active, and only on the phone", () => {
    expect(source).toContain("AppState.addEventListener");
    expect(effect).toContain('"active"');
    const at = source.indexOf("AppState.addEventListener");
    expect(source.slice(source.lastIndexOf("useEffect(", at), at)).toContain('Platform.OS === "web"');
  });

  it("refreshes quietly, through the throttle rule, never offline and never from an offline session", () => {
    expect(effect).toContain("shouldRefreshMemberships(");
    expect(effect).toContain("getIsOnline()");
    expect(effect).toContain("isOfflineSession");
    expect(effect).toContain("refreshMemberships({ silent: true })");
  });

  it("counts a load only when it reached the server, and every start as a try", () => {
    const refresh = source.slice(source.indexOf("const refreshMemberships = useCallback("), source.indexOf("// Fetch memberships when user changes"));
    expect(refresh.indexOf("lastAttemptAt.current = Date.now()")).toBeGreaterThan(-1);
    expect(refresh.indexOf("lastAttemptAt.current = Date.now()")).toBeLessThan(refresh.indexOf("loadMemberships("));
    const loaded = refresh.indexOf("lastLoadedAt.current = Date.now()");
    expect(loaded).toBeGreaterThan(refresh.indexOf("loadMemberships("));
    expect(refresh.slice(refresh.lastIndexOf("if (", loaded), loaded)).toContain('result.source === "network"');
  });
});
