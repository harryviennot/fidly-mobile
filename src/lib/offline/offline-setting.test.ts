import { describe, expect, it } from "bun:test";

import { unreachableError } from "../../api/errors";
import type { Business, Membership } from "../../types/api";
import { memoryStorage } from "../auth/fake-supabase";
import { NOW } from "./fake-phone";
import { createIdentityStore } from "./identity/identity-store";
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

describe("the setting a phone remembers", () => {
  const membership = (business: Business): Membership => ({
    id: "m-1",
    user_id: "user-a",
    business_id: business.id,
    role: "scanner",
    business,
  });

  it("is the last value the server gave, used when the app opens with no connection", async () => {
    const identity = createIdentityStore({ storage: memoryStorage(), now: () => NOW, report: () => {} });
    const off = shop({ offline_scans_enabled: false, offline_scans_off_since: "2026-12-10T09:00:00Z" });

    // Online: the shop list arrives with the setting and is remembered.
    await loadMemberships({ userId: "user-a", offline: false, fetch: async () => [membership(off)], identity });

    // Later, no connection: the remembered list still carries it.
    const lateOffline = await loadMemberships({
      userId: "user-a",
      offline: false,
      fetch: async () => {
        throw unreachableError();
      },
      identity,
    });
    // And again as a cold start offline session.
    const coldStart = await loadMemberships({ userId: "user-a", offline: true, fetch: async () => [], identity });

    for (const result of [lateOffline, coldStart]) {
      expect(result).toMatchObject({ ok: true, source: "cache" });
      expect(result.ok && offlineAllowed(result.data[0].business)).toBe(false);
    }
  });

  it("is refreshed by the next online load, so turning it back on reaches the phone", async () => {
    const identity = createIdentityStore({ storage: memoryStorage(), now: () => NOW, report: () => {} });
    await identity.recordMemberships({ userId: "user-a" }, [membership(shop({ offline_scans_enabled: false }))]);

    await loadMemberships({
      userId: "user-a",
      offline: false,
      fetch: async () => [membership(shop({ offline_scans_enabled: true }))],
      identity,
    });

    const remembered = (await identity.load("user-a"))?.memberships[0].business;
    expect(offlineAllowed(remembered)).toBe(true);
  });
});
