import { describe, expect, it } from "bun:test";

import { timeoutError, unreachableError } from "../../../api/errors";
import type { Membership, ScannableLocationsResponse } from "../../../types/api";
import { memoryStorage } from "../../auth/fake-supabase";
import { refused, NOW } from "../fake-phone";
import { createIdentityStore } from "./identity-store";
import {
  PREFETCH_CONCURRENCY,
  PREFETCH_MAX_SHOPS,
  loadMemberships,
  loadScannableLocations,
  prefetchScannableLocations,
} from "./load-with-cache";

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

describe("the locations of every shop the employee belongs to", () => {
  const shops = ["biz-1", "biz-2", "biz-3"];
  const answerFor = (businessId: string): ScannableLocationsResponse => ({
    ...locations,
    locations: [{ ...locations.locations[0], id: `loc-${businessId}`, business_id: businessId }],
  });

  /** The shop list as an online load leaves it: remembered, not awaited. */
  async function onlineLoad(identity: ReturnType<typeof phone>["identity"], ids: string[]) {
    const result = await loadMemberships({
      userId: "user-a",
      offline: false,
      fetch: async () => ids.map(membership),
      identity,
    });
    if (!result.ok) throw new Error("the shop list did not load");
    return result.data;
  }

  it("are all remembered after an online load, so any shop scans offline later", async () => {
    const { identity } = phone();
    const memberships = await onlineLoad(identity, shops);

    await prefetchScannableLocations({
      userId: "user-a",
      memberships,
      fetch: async (businessId) => answerFor(businessId),
      identity,
    });

    expect(Object.keys((await identity.load("user-a"))?.locations ?? {}).sort()).toEqual(shops);
    // The phone then opens the shop it never selected with no connection.
    const second = await loadScannableLocations({
      userId: "user-a",
      businessId: "biz-2",
      offline: true,
      fetch: failing(unreachableError()),
      identity,
    });
    expect(second).toEqual({ ok: true, data: answerFor("biz-2"), source: "cache" });
  });

  it("leaves out the shop the screen is already loading itself", async () => {
    const { identity } = phone();
    const memberships = await onlineLoad(identity, shops);
    const asked: string[] = [];

    await prefetchScannableLocations({
      userId: "user-a",
      memberships,
      except: "biz-2",
      fetch: async (businessId) => {
        asked.push(businessId);
        return answerFor(businessId);
      },
      identity,
    });

    expect(asked.sort()).toEqual(["biz-1", "biz-3"]);
  });

  it.each([
    ["a shop that cannot be reached", () => failing(unreachableError())],
    ["a shop that answers no", () => failing(refused(403, "ACCESS_DENIED"))],
    ["a shop that fails", () => failing(refused(500))],
    ["a shop that times out", () => failing(timeoutError())],
  ])("goes on with the others after %s, and says nothing", async (_why, failure) => {
    const { identity } = phone();
    const memberships = await onlineLoad(identity, shops);

    await expect(
      prefetchScannableLocations({
        userId: "user-a",
        memberships,
        fetch: (businessId) => (businessId === "biz-2" ? failure()() : Promise.resolve(answerFor(businessId))),
        identity,
      }),
    ).resolves.toBeUndefined();

    expect(Object.keys((await identity.load("user-a"))?.locations ?? {}).sort()).toEqual(["biz-1", "biz-3"]);
  });

  it("keeps what the phone already remembers for a shop that fails this time", async () => {
    const { identity } = phone();
    const memberships = await onlineLoad(identity, shops);
    await identity.recordLocations("user-a", "biz-2", answerFor("biz-2"));

    await prefetchScannableLocations({ userId: "user-a", memberships, fetch: failing(refused(500)), identity });

    expect((await identity.load("user-a"))?.locations["biz-2"]).toEqual(answerFor("biz-2"));
  });

  it("asks a few shops at a time and never more than the cap, for an employee on many teams", async () => {
    const { identity } = phone();
    const many = Array.from({ length: PREFETCH_MAX_SHOPS + 10 }, (_, i) => `biz-${i}`);
    const memberships = await onlineLoad(identity, many);
    let inFlight = 0;
    let peak = 0;
    const asked: string[] = [];

    await prefetchScannableLocations({
      userId: "user-a",
      memberships,
      fetch: async (businessId) => {
        asked.push(businessId);
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 1));
        inFlight -= 1;
        return answerFor(businessId);
      },
      identity,
    });

    expect(asked).toHaveLength(PREFETCH_MAX_SHOPS);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(PREFETCH_CONCURRENCY);
  });

  it("remembers nothing for someone who has signed out while it ran, and stops asking", async () => {
    const { identity } = phone();
    const memberships = await onlineLoad(identity, [...shops, "biz-4", "biz-5", "biz-6"]);
    let signedIn = true;
    const asked: string[] = [];

    await prefetchScannableLocations({
      userId: "user-a",
      memberships,
      fetch: async (businessId) => {
        asked.push(businessId);
        signedIn = false;
        return answerFor(businessId);
      },
      identity,
      canRecord: () => signedIn,
    });

    expect((await identity.load("user-a"))?.locations).toEqual({});
    // Only the requests already under way when they left; nothing new starts.
    expect(asked.length).toBeLessThanOrEqual(PREFETCH_CONCURRENCY);
  });

  it("does nothing for an employee on no team", async () => {
    const { identity } = phone();
    let asked = 0;

    await prefetchScannableLocations({
      userId: "user-a",
      memberships: [],
      fetch: async () => {
        asked += 1;
        return locations;
      },
      identity,
    });

    expect(asked).toBe(0);
  });
});
