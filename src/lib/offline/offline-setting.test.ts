import { describe, expect, it } from "bun:test";

import { unreachableError } from "../../api/errors";
import type { Business, Membership } from "../../types/api";
import { fakeIdentityStore } from "./fake-phone";
import { loadMemberships } from "./identity/load-with-cache";
import { offlineAllowed } from "./offline-setting";

const shop = (settings?: Record<string, unknown>): Business => ({
  id: "biz-1",
  name: "Cafe",
  url_slug: "cafe",
  logo_url: null,
  subscription_tier: "growth",
  settings: settings as Record<string, unknown>,
});

describe("whether a shop lets its employees scan offline", () => {
  it.each([
    ["the owner left it on", { offline_scans_enabled: true }, true],
    ["the owner turned it off", { offline_scans_enabled: false, offline_scans_off_since: "2026-12-10T09:00:00Z" }, false],
    // Shops created before the setting existed have no key: on.
    ["the shop never set it", {}, true],
    ["the shop has no settings at all", undefined, true],
    // Only a real JSON false turns it off, so a damaged value can't lock a shop out of scanning offline.
    ["the value is not a boolean", { offline_scans_enabled: "false" }, true],
    ["the value is null", { offline_scans_enabled: null }, true],
    ["other settings are present", { levels_enabled: false, language: "fr" }, true],
  ])("%s", (_case, settings, expected) => {
    expect(offlineAllowed(shop(settings))).toBe(expected);
  });

  it("is on when there is no shop to ask", () => {
    expect(offlineAllowed(null)).toBe(true);
    expect(offlineAllowed(undefined)).toBe(true);
  });
});

describe("the owner's switch for one employee", () => {
  const member = (fields: Partial<Membership> = {}): Membership => ({
    id: "m-1",
    user_id: "user-a",
    business_id: "biz-1",
    role: "scanner",
    ...fields,
  });
  const on = shop({ offline_scans_enabled: true });
  const off = shop({ offline_scans_enabled: false, offline_scans_off_since: "2026-12-10T09:00:00Z" });
  const memberOff = member({ offline_scans_enabled: false, offline_scans_off_since: "2026-12-10T09:00:00Z" });

  it.each([
    ["both switches on", on, member({ offline_scans_enabled: true }), true],
    ["both absent", shop({}), member(), true],
    ["the shop on and the employee's switch off", on, memberOff, false],
    ["the shop off and the employee's switch on", off, member({ offline_scans_enabled: true }), false],
    ["the shop off and the employee's switch absent", off, member(), false],
    ["both off", off, memberOff, false],
    // Only a real false turns it off, as for the shop.
    ["the employee's value is not a boolean", on, member({ offline_scans_enabled: "false" as never }), true],
    ["the employee's value is null", on, member({ offline_scans_enabled: null as never }), true],
  ])("%s", (_case, business, membership, expected) => {
    expect(offlineAllowed(business, membership)).toBe(expected);
  });

  it("follows the shop alone when there is no membership to ask", () => {
    expect(offlineAllowed(on, null)).toBe(true);
    expect(offlineAllowed(off, undefined)).toBe(false);
  });

  it("is off for this employee and not for the others on the same team", () => {
    expect(offlineAllowed(on, memberOff)).toBe(false);
    expect(offlineAllowed(on, member({ id: "m-2", user_id: "user-b" }))).toBe(true);
  });
});

describe.each([
  ["the shop's switch", "shop"],
  ["the employee's own switch", "employee"],
] as const)("%s as a phone remembers it", (_name, which) => {
  const OFF_SINCE = "2026-12-10T09:00:00Z";

  /** The shop list with this switch on or off, the other one left on. */
  const team = (enabled: boolean): Membership[] => {
    const offSince = enabled ? {} : { offline_scans_off_since: OFF_SINCE };
    const business = shop({ offline_scans_enabled: which === "shop" ? enabled : true, ...(which === "shop" ? offSince : {}) });
    return [
      {
        id: "m-1",
        user_id: "user-a",
        business_id: business.id,
        role: "scanner",
        business,
        ...(which === "employee" ? { offline_scans_enabled: enabled, ...offSince } : {}),
      },
    ];
  };
  const allowedFor = (memberships: Membership[] | undefined) =>
    offlineAllowed(memberships?.[0]?.business, memberships?.[0]);

  it("is the last value the server gave, used when the connection drops and on a cold start", async () => {
    const identity = fakeIdentityStore();
    await loadMemberships({ userId: "user-a", offline: false, fetch: async () => team(false), identity });

    const lateOffline = await loadMemberships({
      userId: "user-a",
      offline: false,
      fetch: async () => {
        throw unreachableError();
      },
      identity,
    });
    const coldStart = await loadMemberships({ userId: "user-a", offline: true, fetch: async () => [], identity });

    for (const result of [lateOffline, coldStart]) {
      expect(result).toMatchObject({ ok: true, source: "cache" });
      expect(allowedFor(result.ok ? result.data : undefined)).toBe(false);
    }
  });

  it("keeps the time it was turned off with the remembered shop list", async () => {
    const identity = fakeIdentityStore();
    await loadMemberships({ userId: "user-a", offline: false, fetch: async () => team(false), identity });

    const [remembered] = (await identity.load("user-a"))?.memberships ?? [];
    const offSince = which === "shop" ? remembered.business?.settings.offline_scans_off_since : remembered.offline_scans_off_since;
    expect(offSince).toBe(OFF_SINCE);
  });

  it("is refreshed by the next online load, so turning it back on reaches the phone", async () => {
    const identity = fakeIdentityStore();
    await identity.recordMemberships({ userId: "user-a" }, team(false));

    await loadMemberships({ userId: "user-a", offline: false, fetch: async () => team(true), identity });

    expect(allowedFor((await identity.load("user-a"))?.memberships)).toBe(true);
  });
});
