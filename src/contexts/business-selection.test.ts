import { describe, expect, it } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { protectedLanding } from "../lib/protected-landing";
import { createSelectionOwner, isMembershipsResolved } from "./business-selection";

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

describe("the business provider", () => {
  it("reports whether the shop list is answered through that rule", () => {
    const source = readFileSync(join(import.meta.dir, "business-context.tsx"), "utf8");

    expect(source).toMatch(/membershipsResolved:\s*isMembershipsResolved\(/);
  });
});
