import { describe, expect, it } from "bun:test";

import { timeoutError, unreachableError } from "../../../api/errors";
import type { Membership, ScannableLocationsResponse } from "../../../types/api";
import { memoryStorage } from "../../auth/fake-supabase";
import { refused, NOW } from "../fake-phone";
import { createIdentityStore } from "./identity-store";
import { loadMemberships, loadScannableLocations } from "./load-with-cache";

const membership = (businessId: string): Membership => ({
  id: `m-${businessId}`,
  user_id: "user-a",
  business_id: businessId,
  role: "scanner",
});

const locations: ScannableLocationsResponse = {
  locations: [
    {
      id: "loc-1",
      business_id: "biz-1",
      name: "Main street",
      slug: "main",
      latitude: null,
      longitude: null,
      radius_meters: 150,
      is_primary: true,
    },
  ],
  requires_location: true,
  scope: "assigned",
};

function phone() {
  const identity = createIdentityStore({ storage: memoryStorage(), now: () => NOW, report: () => {} });
  return { identity };
}

const failing = (error: unknown) => async () => {
  throw error;
};

describe("the shop list when the employee is online", () => {
  it("is what the server says, and is remembered for the next time offline", async () => {
    const { identity } = phone();

    const result = await loadMemberships({
      userId: "user-a",
      email: "ana@example.com",
      offline: false,
      fetch: async () => [membership("biz-1")],
      identity,
    });

    expect(result).toEqual({ ok: true, data: [membership("biz-1")], source: "network" });
    expect((await identity.load("user-a"))?.memberships).toEqual([membership("biz-1")]);
  });

  it("does not remember it for someone who has already signed out", async () => {
    const { identity } = phone();

    await loadMemberships({
      userId: "user-a",
      offline: false,
      fetch: async () => [membership("biz-1")],
      identity,
      canRecord: () => false,
    });

    expect(await identity.load("user-a")).toBeNull();
  });
});

describe("the shop list when the connection is down", () => {
  it.each([
    ["nothing could be sent", unreachableError()],
    ["the request timed out", timeoutError()],
  ])("falls back to the remembered list when %s", async (_why, error) => {
    const { identity } = phone();
    await identity.recordMemberships({ userId: "user-a", email: null }, [membership("biz-1"), membership("biz-2")]);

    const result = await loadMemberships({ userId: "user-a", offline: false, fetch: failing(error), identity });

    expect(result).toMatchObject({ ok: true, source: "cache" });
    expect(result.ok && result.data.map((m) => m.business_id)).toEqual(["biz-1", "biz-2"]);
  });

  it("reports a network failure, never the raw code, when nothing is remembered", async () => {
    const { identity } = phone();

    const result = await loadMemberships({
      userId: "user-a",
      offline: false,
      fetch: failing(unreachableError()),
      identity,
    });

    expect(result).toEqual({ ok: false, failure: "network" });
    expect(JSON.stringify(result)).not.toContain("NETWORK_UNREACHABLE");
  });

  it("does not take a remembered empty list for a team", async () => {
    const { identity } = phone();
    await identity.recordMemberships({ userId: "user-a", email: null }, []);

    const result = await loadMemberships({
      userId: "user-a",
      offline: false,
      fetch: failing(unreachableError()),
      identity,
    });

    expect(result).toEqual({ ok: false, failure: "network" });
  });

  it("does not use someone else's remembered list", async () => {
    const { identity } = phone();
    await identity.recordMemberships({ userId: "user-b", email: null }, [membership("biz-9")]);

    const result = await loadMemberships({
      userId: "user-a",
      offline: false,
      fetch: failing(unreachableError()),
      identity,
    });

    expect(result).toEqual({ ok: false, failure: "network" });
  });
});

describe("a refusal is never answered from memory", () => {
  it.each([
    ["removed from the team", refused(403, "ACCESS_DENIED")],
    ["a server fault", refused(500)],
    ["an expired session", refused(401)],
  ])("%s", async (_why, error) => {
    const { identity } = phone();
    await identity.recordMemberships({ userId: "user-a", email: null }, [membership("biz-1")]);

    const result = await loadMemberships({ userId: "user-a", offline: false, fetch: failing(error), identity });

    expect(result).toEqual({ ok: false, failure: "other" });
  });
});

describe("the offline session", () => {
  it("shows the remembered shops without asking the network", async () => {
    const { identity } = phone();
    await identity.recordMemberships({ userId: "user-a", email: null }, [membership("biz-1")]);
    let asked = 0;

    const result = await loadMemberships({
      userId: "user-a",
      offline: true,
      fetch: async () => {
        asked += 1;
        return [];
      },
      identity,
    });

    expect(asked).toBe(0);
    expect(result).toMatchObject({ ok: true, source: "cache" });
  });
});

describe("the locations a shop lets this employee scan at", () => {
  it("are remembered per shop and served per shop when the connection is down", async () => {
    const { identity } = phone();
    await identity.recordMemberships({ userId: "user-a", email: null }, [membership("biz-1"), membership("biz-2")]);

    const online = await loadScannableLocations({
      userId: "user-a",
      businessId: "biz-1",
      offline: false,
      fetch: async () => locations,
      identity,
    });
    const offline = await loadScannableLocations({
      userId: "user-a",
      businessId: "biz-1",
      offline: false,
      fetch: failing(unreachableError()),
      identity,
    });
    const otherShop = await loadScannableLocations({
      userId: "user-a",
      businessId: "biz-2",
      offline: false,
      fetch: failing(unreachableError()),
      identity,
    });

    expect(online).toEqual({ ok: true, data: locations, source: "network" });
    expect(offline).toEqual({ ok: true, data: locations, source: "cache" });
    expect(otherShop).toEqual({ ok: false, failure: "network" });
  });

  it("keep their own answer to a refusal", async () => {
    const { identity } = phone();
    await identity.recordMemberships({ userId: "user-a", email: null }, [membership("biz-1")]);

    const result = await loadScannableLocations({
      userId: "user-a",
      businessId: "biz-1",
      offline: false,
      fetch: failing(refused(403, "ACCESS_DENIED")),
      identity,
    });

    expect(result).toEqual({ ok: false, failure: "other" });
  });
});
