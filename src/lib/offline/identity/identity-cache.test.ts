import { describe, expect, it } from "bun:test";

import type { Membership, ScannableLocationsResponse } from "../../../types/api";
import { DAY, MINUTE, NOW } from "../fake-phone";
import {
  decideLaunch,
  parseIdentityCache,
  serializeIdentityCache,
  type OfflineIdentityCache,
} from "./identity-cache";

const membership: Membership = {
  id: "m1",
  user_id: "user-a",
  business_id: "biz-1",
  role: "scanner",
};
const locations: ScannableLocationsResponse = {
  locations: [
    {
      id: "loc-1",
      business_id: "biz-1",
      name: "Main street",
      slug: "main",
      latitude: 48.85,
      longitude: 2.35,
      radius_meters: 150,
      is_primary: true,
    },
  ],
  requires_location: false,
  scope: "assigned",
};

function cache(overrides: Partial<OfflineIdentityCache> = {}): OfflineIdentityCache {
  return {
    userId: "user-a",
    lastOnlineAt: NOW - DAY,
    memberships: [membership],
    locations: { "biz-1": locations },
    ...overrides,
  };
}

describe("opening the app with no connection", () => {
  it("lets an employee in who was online less than a week ago", () => {
    const decision = decideLaunch({
      cache: cache({ lastOnlineAt: NOW - 7 * DAY + MINUTE }),
      hasStoredSession: true,
      now: NOW,
    });

    expect(decision).toBe("offline_session");
  });

  it("shows the welcome screen once the cache is a week old", () => {
    const decision = decideLaunch({
      cache: cache({ lastOnlineAt: NOW - 7 * DAY - MINUTE }),
      hasStoredSession: true,
      now: NOW,
    });

    expect(decision).toBe("welcome");
  });

  it("shows the welcome screen with no stored session, however fresh the cache", () => {
    expect(decideLaunch({ cache: cache(), hasStoredSession: false, now: NOW })).toBe("welcome");
  });

  it("shows the welcome screen on a phone that never cached an identity", () => {
    expect(decideLaunch({ cache: null, hasStoredSession: true, now: NOW })).toBe("welcome");
  });

  it("never shows one employee's shops to another employee's session", () => {
    const decision = decideLaunch({
      cache: cache({ userId: "user-a" }),
      hasStoredSession: true,
      sessionUserId: "user-b",
      now: NOW,
    });

    expect(decision).toBe("welcome");
  });

  it("accepts a few minutes of clock correction but not a clock set far back", () => {
    const slightlyAhead = cache({ lastOnlineAt: NOW + 2 * MINUTE });
    const wellAhead = cache({ lastOnlineAt: NOW + DAY });

    expect(decideLaunch({ cache: slightlyAhead, hasStoredSession: true, now: NOW })).toBe("offline_session");
    expect(decideLaunch({ cache: wellAhead, hasStoredSession: true, now: NOW })).toBe("welcome");
  });
});

describe("the cached identity on disk", () => {
  it("reads back what it wrote", () => {
    const original = cache();

    expect(parseIdentityCache(serializeIdentityCache(original))).toEqual(original);
  });

  it.each<[string, string | null | undefined]>([
    ["nothing stored", null],
    ["an empty string", ""],
    ["text that is not JSON", "{not json"],
    ["a JSON value that is not an object", "[1,2]"],
    ["a version this build does not know", JSON.stringify({ v: 2, ...cache() })],
    ["no version", JSON.stringify(cache())],
    ["a missing user", JSON.stringify({ v: 1, ...cache(), userId: undefined })],
    ["memberships that are not a list", JSON.stringify({ v: 1, ...cache(), memberships: "none" })],
    ["a last online time that is not a number", JSON.stringify({ v: 1, ...cache(), lastOnlineAt: "yesterday" })],
  ])("reads %s as no cache", (_label, raw) => {
    expect(parseIdentityCache(raw)).toBeNull();
  });
});
