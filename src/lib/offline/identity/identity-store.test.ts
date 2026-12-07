import { describe, expect, it } from "bun:test";

import type { Membership, ScannableLocationsResponse } from "../../../types/api";
import { memoryStorage } from "../../auth/fake-supabase";
import { DAY, NOW } from "../fake-phone";
import { createIdentityStore, identityStorageKey } from "./identity-store";

const membership = (businessId: string, userId = "user-a"): Membership => ({
  id: `m-${businessId}-${userId}`,
  user_id: userId,
  business_id: businessId,
  role: "scanner",
});

const locationsFor = (businessId: string, requiresLocation = false): ScannableLocationsResponse => ({
  locations: [
    {
      id: `loc-${businessId}`,
      business_id: businessId,
      name: "Main street",
      slug: "main",
      latitude: null,
      longitude: null,
      radius_meters: 150,
      is_primary: true,
    },
  ],
  requires_location: requiresLocation,
  scope: "assigned",
});

function phone() {
  const storage = memoryStorage();
  const clock = { now: NOW };
  const reports: unknown[] = [];
  const store = createIdentityStore({ storage, now: () => clock.now, report: (event) => reports.push(event) });
  return { storage, clock, reports, store };
}

const ana = { userId: "user-a", email: "ana@example.com" };

describe("what the phone remembers about an employee after an online load", () => {
  it("keeps who they are, their shops, the locations they scan at and when it last reached the server", async () => {
    const { store, clock } = phone();
    clock.now = NOW - 2 * DAY;
    await store.recordMemberships(ana, [membership("biz-1"), membership("biz-2")]);
    await store.recordLocations("user-a", "biz-1", locationsFor("biz-1", true));

    const identity = await store.load("user-a");

    expect(identity?.userId).toBe("user-a");
    expect(identity?.email).toBe("ana@example.com");
    expect(identity?.memberships.map((m) => m.business_id)).toEqual(["biz-1", "biz-2"]);
    expect(identity?.locations["biz-1"].requires_location).toBe(true);
    expect(identity?.locations["biz-2"]).toBeUndefined();
    expect(identity?.lastOnlineAt).toBe(NOW - 2 * DAY);
  });

  it("moves the last-online time forward on every successful load", async () => {
    const { store, clock } = phone();
    clock.now = NOW - 3 * DAY;
    await store.recordMemberships(ana, [membership("biz-1")]);
    clock.now = NOW;
    await store.recordLocations("user-a", "biz-1", locationsFor("biz-1"));

    expect((await store.load("user-a"))?.lastOnlineAt).toBe(NOW);
  });

  it("keeps a business's locations when only the shop list is refreshed, and drops a shop they left", async () => {
    const { store } = phone();
    await store.recordMemberships(ana, [membership("biz-1"), membership("biz-2")]);
    await store.recordLocations("user-a", "biz-1", locationsFor("biz-1"));
    await store.recordLocations("user-a", "biz-2", locationsFor("biz-2"));

    await store.recordMemberships(ana, [membership("biz-1")]);

    const identity = await store.load("user-a");
    expect(Object.keys(identity?.locations ?? {})).toEqual(["biz-1"]);
  });

  it("does not invent an identity from locations alone", async () => {
    const { store } = phone();

    await store.recordLocations("user-a", "biz-1", locationsFor("biz-1"));

    expect(await store.load("user-a")).toBeNull();
  });

  it("keeps both when the shop list and the locations arrive at the same moment", async () => {
    const { store } = phone();
    await store.recordMemberships(ana, [membership("biz-1")]);

    await Promise.all([
      store.recordMemberships(ana, [membership("biz-1"), membership("biz-2")]),
      store.recordLocations("user-a", "biz-1", locationsFor("biz-1")),
      store.recordLocations("user-a", "biz-2", locationsFor("biz-2")),
    ]);

    const identity = await store.load("user-a");
    expect(identity?.memberships).toHaveLength(2);
    expect(Object.keys(identity?.locations ?? {}).sort()).toEqual(["biz-1", "biz-2"]);
  });
});

describe("two employees sharing one phone", () => {
  it("never see each other's identity", async () => {
    const { store } = phone();
    await store.recordMemberships(ana, [membership("biz-1")]);
    await store.recordMemberships({ userId: "user-b", email: "ben@example.com" }, [membership("biz-9", "user-b")]);

    expect((await store.load("user-a"))?.memberships[0].business_id).toBe("biz-1");
    expect((await store.load("user-b"))?.memberships[0].business_id).toBe("biz-9");
  });

  it("forgets only the employee who signed out", async () => {
    const { store, storage } = phone();
    await store.recordMemberships(ana, [membership("biz-1")]);
    await store.recordMemberships({ userId: "user-b", email: null }, [membership("biz-9", "user-b")]);

    await store.clear("user-a");

    expect(await store.load("user-a")).toBeNull();
    expect(await store.load("user-b")).not.toBeNull();
    expect(storage.items.has(identityStorageKey("user-a"))).toBe(false);
  });
});

describe("a phone whose storage misbehaves", () => {
  it("reads damaged text as nothing remembered and says so", async () => {
    const { store, storage, reports } = phone();
    storage.items.set(identityStorageKey("user-a"), "{not json");

    expect(await store.load("user-a")).toBeNull();
    expect(reports).toHaveLength(1);
  });

  it("reads an unreadable store as nothing remembered", async () => {
    const { store, storage, reports } = phone();
    storage.getItem = async () => {
      throw new Error("keychain unavailable");
    };

    expect(await store.load("user-a")).toBeNull();
    expect(reports).toHaveLength(1);
  });

  it("never breaks the online load that was recording", async () => {
    const { store, storage, reports } = phone();
    storage.setItem = async () => {
      throw new Error("disk full");
    };

    await store.recordMemberships(ana, [membership("biz-1")]);

    expect(reports).toHaveLength(1);
  });
});
