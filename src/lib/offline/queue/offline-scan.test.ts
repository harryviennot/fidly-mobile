import { describe, expect, it } from "bun:test";

import { CARD_X, NOW, createFakePhone, isoAt } from "../fake-phone";
import { buildOfflineScan, createScreenKey, offlineSaveGate } from "./offline-scan";
import { createQueueController } from "./queue-controller";
import { createQueueStore } from "./queue-store";

const base = { businessId: "biz-1", qrId: CARD_X, clientKey: "key-1", now: NOW };

describe("the scan the offline screen saves", () => {
  it("is a quantity for a stamp shop, and never carries an amount", () => {
    const scan = buildOfflineScan({ ...base, program: "stamp", quantity: 3, amount: 0, locationId: null });

    expect(scan).toEqual({
      clientKey: "key-1",
      businessId: "biz-1",
      qrId: CARD_X,
      action: "stamp",
      quantity: 3,
      scannedAt: isoAt(NOW),
    });
  });

  it("is an amount for a points shop, and never carries a quantity", () => {
    const scan = buildOfflineScan({ ...base, program: "points", quantity: 3, amount: 12.5, locationId: null });

    expect(scan).toMatchObject({ action: "points", amount: 12.5 });
    expect(scan).not.toHaveProperty("quantity");
  });

  it("carries the selected location, and leaves it out when there is none", () => {
    expect(buildOfflineScan({ ...base, program: "stamp", quantity: 1, amount: 0, locationId: "loc-1" })).toMatchObject({
      locationId: "loc-1",
    });
    expect(buildOfflineScan({ ...base, program: "stamp", quantity: 1, amount: 0, locationId: null })).not.toHaveProperty(
      "locationId",
    );
  });

  it("is stamped with the time of the press, as an ISO date with an offset", () => {
    const scan = buildOfflineScan({ ...base, program: "stamp", quantity: 1, amount: 0, now: NOW - 90_000 });

    expect(scan.scannedAt).toBe(isoAt(NOW - 90_000));
    expect(Date.parse(scan.scannedAt)).toBe(NOW - 90_000);
  });
});

describe("whether Save scan is allowed", () => {
  const stamp = { program: "stamp" as const, amount: 0, requiresLocation: false, hasLocation: false };

  it.each([
    ["a stamp shop with no location to pick", stamp, true],
    ["a points shop with an amount typed", { ...stamp, program: "points" as const, amount: 4.2 }, true],
    ["a points shop with nothing typed", { ...stamp, program: "points" as const, amount: 0 }, false],
    ["a shop whose program this phone has never seen", { ...stamp, program: null }, false],
    ["a shop that needs a location and has none selected", { ...stamp, requiresLocation: true }, false],
    ["a shop that needs a location and has one selected", { ...stamp, requiresLocation: true, hasLocation: true }, true],
  ] as const)("%s: allowed %s", (_name, input, expected) => {
    expect(offlineSaveGate(input).canSave).toBe(expected);
  });

  it("says a location is missing only when the shop needs one", () => {
    expect(offlineSaveGate({ ...stamp, requiresLocation: true }).missingLocation).toBe(true);
    expect(offlineSaveGate({ ...stamp, requiresLocation: true, hasLocation: true }).missingLocation).toBe(false);
    expect(offlineSaveGate(stamp).missingLocation).toBe(false);
  });
});

describe("pressing Save twice", () => {
  it("mints one key for the screen, however many times it is asked", () => {
    let minted = 0;
    const key = createScreenKey(() => `key-${(minted += 1)}`);

    expect([key(), key(), key()]).toEqual(["key-1", "key-1", "key-1"]);
    expect(minted).toBe(1);
  });

  it("saves one scan on the phone, because the second save carries the same key", async () => {
    const phone = createFakePhone();
    const controller = createQueueController({
      store: createQueueStore({ storage: phone.storage }),
      userId: "user-a",
      send: async () => ({}),
      now: () => NOW,
      sleep: async () => {},
      after: () => () => {},
    });
    const key = createScreenKey(() => "one-key-per-screen");
    const press = () =>
      controller.save(buildOfflineScan({ ...base, clientKey: key(), program: "stamp", quantity: 2, amount: 0 }));

    const first = await press();
    const second = await press();

    expect(first).toEqual({ ok: true, added: true, waiting: 1 });
    expect(second).toEqual({ ok: true, added: false, waiting: 1 });
    expect(controller.getState().waiting).toHaveLength(1);
  });
});
