import { describe, expect, it } from "bun:test";

import { explainCardMiss, waitingScanForCard } from "./card-scans";
import { CARD_X, CARD_Y, DAY, MINUTE, NOW, isoAt } from "../fake-phone";
import type { QueuedScan } from "./types";

function scan(overrides: Partial<QueuedScan> = {}): QueuedScan {
  return {
    clientKey: "k",
    userId: "user-a",
    businessId: "biz-1",
    qrId: CARD_X,
    action: "stamp",
    scannedAt: isoAt(NOW - MINUTE),
    status: "waiting",
    attempts: 0,
    ...overrides,
  };
}

const card = { businessId: "biz-1", qrId: CARD_X };

describe("a scan already waiting for the card in front of the employee", () => {
  it("is found at any age while it waits, so a saved scan is never counted twice by a rescan", () => {
    const old = scan({ clientKey: "old", scannedAt: isoAt(NOW - 3 * DAY) });

    expect(waitingScanForCard([old], card)?.clientKey).toBe("old");
  });

  it("is found only inside the window when the screen is offline and asks for recent ones", () => {
    const window = { now: NOW, windowMs: 10 * MINUTE };

    expect(waitingScanForCard([scan({ scannedAt: isoAt(NOW - 9 * MINUTE) })], card, window)).not.toBeNull();
    expect(waitingScanForCard([scan({ scannedAt: isoAt(NOW - 11 * MINUTE) })], card, window)).toBeNull();
  });

  it.each([
    ["another card", { qrId: CARD_Y }],
    ["the same card id at another shop", { businessId: "biz-2" }],
    ["a scan the server already refused", { status: "not_added" as const }],
  ])("is not found for %s", (_name, overrides) => {
    expect(waitingScanForCard([scan(overrides)], card)).toBeNull();
  });

  it("is the most recent one when several wait", () => {
    const list = [scan({ clientKey: "first" }), scan({ clientKey: "second" })];

    expect(waitingScanForCard(list, card)?.clientKey).toBe("second");
  });
});

describe("why a lookup missed a card that has a scan waiting", () => {
  const window = { now: NOW, windowMs: 10 * MINUTE };

  it("says nothing when no waiting scan has this card, which is the ordinary case", () => {
    expect(explainCardMiss([scan({ qrId: CARD_Y })], card, window)).toBeNull();
    expect(explainCardMiss([scan({ status: "not_added" })], card, window)).toBeNull();
  });

  it("counts a waiting scan for the same card at another shop", () => {
    expect(explainCardMiss([scan({ businessId: "biz-2" })], card, window)).toEqual({
      sameCardOtherShop: 1,
      sameCardOutsideWindow: 0,
    });
  });

  it("counts a waiting scan for the same card saved before the window", () => {
    expect(explainCardMiss([scan({ scannedAt: isoAt(NOW - 11 * MINUTE) })], card, window)).toEqual({
      sameCardOtherShop: 0,
      sameCardOutsideWindow: 1,
    });
  });
});
