import { describe, expect, it } from "bun:test";

import { CARD_X, CARD_Y, DAY, HOUR, MINUTE, NOW, createFakePhone, isoAt, newScan } from "../fake-phone";
import { OfflineQueueError, createQueueStore, queueStorageKey, type QueueStorageEvent } from "./queue-store";
import { QUEUE_LIMIT } from "../constants";
import { serializeQueue } from "./queue-format";
import type { QueuedScan } from "./types";

function openQueue() {
  const phone = createFakePhone();
  const events: QueueStorageEvent[] = [];
  const store = createQueueStore({ storage: phone.storage, report: (e) => events.push(e) });
  return { ...phone, store, events };
}

/** A phone that already holds `count` waiting scans for `user-a`. */
async function openQueueHolding(count: number) {
  const phone = openQueue();
  const held: QueuedScan[] = Array.from({ length: count }, (_, i) => ({
    ...newScan({ clientKey: `held-${i}` }),
    status: "waiting",
    attempts: 0,
  }));
  await phone.storage.setItem(queueStorageKey("user-a"), serializeQueue(held));
  return phone;
}

describe("saving a scan", () => {
  it("keeps the scan, readable after the app restarts", async () => {
    const { store, storage } = openQueue();
    await store.enqueue(newScan({ clientKey: "k1", qrId: CARD_X, quantity: 3, locationId: "loc-1" }));

    const reopened = createQueueStore({ storage });
    const [scan] = await reopened.list("user-a");

    expect(scan).toMatchObject({
      clientKey: "k1",
      qrId: CARD_X,
      quantity: 3,
      locationId: "loc-1",
      status: "waiting",
      attempts: 0,
    });
  });

  it("stores it encrypted: the card id is not readable in the data store", async () => {
    const { store, dataItems } = openQueue();
    await store.enqueue(newScan({ qrId: "11111111-2222-3333-4444-555555555555" }));

    const stored = [...dataItems.values()].join("");
    expect(stored).not.toContain("11111111-2222-3333-4444-555555555555");
  });

  it.each(["card-1", "", "../../admin", "11111111-2222-3333-4444-55555555555", "x".repeat(200)])(
    "refuses a card id that is not a card id: %p",
    async (qrId) => {
      const { store } = openQueue();

      const refusal = await store.enqueue(newScan({ qrId })).catch((e) => e);

      expect(refusal).toBeInstanceOf(OfflineQueueError);
      expect(refusal.code).toBe("INVALID_SCAN");
      expect(await store.list("user-a")).toEqual([]);
    },
  );

  it("counts a scan saved twice with the same key once", async () => {
    // A timed-out scan saved for later, then saved again by a second tap.
    const { store } = openQueue();
    const scan = newScan({ clientKey: "same-key" });

    const first = await store.enqueue(scan);
    const second = await store.enqueue(scan);

    expect(first.added).toBe(true);
    expect(second.added).toBe(false);
    expect(await store.list("user-a")).toHaveLength(1);
  });

  it("keeps every scan when two are saved at the same moment", async () => {
    const { store } = openQueue();

    await Promise.all(Array.from({ length: 10 }, () => store.enqueue(newScan())));

    expect(await store.list("user-a")).toHaveLength(10);
  });

  it("lists scans oldest first", async () => {
    const { store } = openQueue();
    await store.enqueue(newScan({ clientKey: "later", scannedAt: isoAt(NOW) }));
    await store.enqueue(newScan({ clientKey: "earlier", scannedAt: isoAt(NOW - HOUR) }));

    const keys = (await store.list("user-a")).map((s) => s.clientKey);

    expect(keys).toEqual(["earlier", "later"]);
  });

  it("refuses the 201st waiting scan with a typed error and keeps the 200", async () => {
    const { store } = await openQueueHolding(QUEUE_LIMIT);

    const refusal = await store.enqueue(newScan()).catch((e) => e);

    expect(refusal).toBeInstanceOf(OfflineQueueError);
    expect(refusal.code).toBe("QUEUE_FULL");
    expect(await store.list("user-a")).toHaveLength(QUEUE_LIMIT);
  });

  it("does not count scans that were not added toward the 200", async () => {
    const { store } = await openQueueHolding(QUEUE_LIMIT);
    await store.markNotAdded("user-a", "held-0", "limit_reached");

    const added = await store.enqueue(newScan());

    expect(added.added).toBe(true);
  });

  it("answers a repeat of a saved scan even when the queue is full", async () => {
    const { store } = await openQueueHolding(QUEUE_LIMIT);

    const again = await store.enqueue(newScan({ clientKey: "held-0" }));

    expect(again.added).toBe(false);
  });

  it("refuses a points scan with no amount", async () => {
    const { store } = openQueue();

    const refusal = await store.enqueue(newScan({ action: "points" })).catch((e) => e);

    expect(refusal.code).toBe("INVALID_SCAN");
  });

  it("tells the screen when the phone could not write the scan", async () => {
    const { store, faults } = openQueue();
    faults.failWrites = true;

    const refusal = await store.enqueue(newScan()).catch((e) => e);

    expect(refusal.code).toBe("STORAGE_WRITE_FAILED");
  });
});

describe("two employees on one phone", () => {
  it("keeps each employee's scans apart, and clearing one leaves the other", async () => {
    const { store } = openQueue();
    await store.enqueue(newScan({ userId: "user-a", clientKey: "a1" }));
    await store.enqueue(newScan({ userId: "user-b", clientKey: "b1" }));

    expect((await store.list("user-a")).map((s) => s.clientKey)).toEqual(["a1"]);
    expect((await store.list("user-b")).map((s) => s.clientKey)).toEqual(["b1"]);

    await store.clear("user-a");

    expect(await store.list("user-a")).toEqual([]);
    expect((await store.list("user-b")).map((s) => s.clientKey)).toEqual(["b1"]);
  });

  it("does not let one employee's 200 scans block the other's first", async () => {
    const { store } = await openQueueHolding(QUEUE_LIMIT);

    const added = await store.enqueue(newScan({ userId: "user-b" }));

    expect(added.added).toBe(true);
  });
});

describe("what happens to a waiting scan", () => {
  it("removes a sent scan", async () => {
    const { store } = openQueue();
    await store.enqueue(newScan({ clientKey: "k1" }));
    await store.enqueue(newScan({ clientKey: "k2" }));

    await store.remove("user-a", "k1");

    expect((await store.list("user-a")).map((s) => s.clientKey)).toEqual(["k2"]);
  });

  it("keeps a scan that was not added, with its reason, until it is removed", async () => {
    const { store } = openQueue();
    await store.enqueue(newScan({ clientKey: "k1" }));

    await store.markNotAdded("user-a", "k1", "card_not_found");

    expect(await store.list("user-a")).toMatchObject([
      { clientKey: "k1", status: "not_added", reason: "card_not_found" },
    ]);
  });

  it("notes why a try is still waiting and counts the attempt", async () => {
    const { store } = openQueue();
    await store.enqueue(newScan({ clientKey: "k1" }));

    await store.noteRetry("user-a", "k1", "server");
    await store.noteRetry("user-a", "k1", "timeout");

    expect(await store.list("user-a")).toMatchObject([
      { status: "waiting", note: "timeout", attempts: 2 },
    ]);
  });

  it("ignores a result for a scan that is already gone", async () => {
    const { store } = openQueue();

    await store.remove("user-a", "missing");
    await store.markNotAdded("user-a", "missing", "too_old");
    await store.noteRetry("user-a", "missing", "server");

    expect(await store.list("user-a")).toEqual([]);
  });
});

describe("scans that outlive seven days", () => {
  it("moves a scan older than seven days to not added with reason too_old", async () => {
    const { store } = openQueue();
    await store.enqueue(newScan({ clientKey: "stale", scannedAt: isoAt(NOW - 7 * DAY - MINUTE) }));
    await store.enqueue(newScan({ clientKey: "fresh", scannedAt: isoAt(NOW - 7 * DAY + MINUTE) }));

    const expired = await store.expire("user-a", NOW);

    expect(expired.map((s) => s.clientKey)).toEqual(["stale"]);
    expect(await store.list("user-a")).toMatchObject([
      { clientKey: "stale", status: "not_added", reason: "too_old" },
      { clientKey: "fresh", status: "waiting" },
    ]);
  });

  it("leaves a scan that was already not added with its first reason", async () => {
    const { store } = openQueue();
    await store.enqueue(newScan({ clientKey: "k1", scannedAt: isoAt(NOW - 8 * DAY) }));
    await store.markNotAdded("user-a", "k1", "card_not_found");

    const expired = await store.expire("user-a", NOW);

    expect(expired).toEqual([]);
    expect(await store.list("user-a")).toMatchObject([{ reason: "card_not_found" }]);
  });
});

describe("the same card twice in a row", () => {
  it("finds a waiting scan for that card from the last ten minutes", async () => {
    const { store } = openQueue();
    await store.enqueue(
      newScan({ clientKey: "recent", businessId: "biz-1", qrId: CARD_X, scannedAt: isoAt(NOW - 9 * MINUTE) }),
    );

    const found = await store.findRecentForCard("user-a", "biz-1", CARD_X, NOW);

    expect(found?.clientKey).toBe("recent");
  });

  it.each([
    ["older than ten minutes", { scannedAt: isoAt(NOW - 11 * MINUTE) }],
    ["another card", { qrId: CARD_Y }],
    ["the same id at another business", { businessId: "biz-2" }],
  ])("does not find a scan that is %s", async (_label, overrides) => {
    const { store } = openQueue();
    await store.enqueue(newScan({ businessId: "biz-1", qrId: CARD_X, scannedAt: isoAt(NOW - MINUTE), ...overrides }));

    expect(await store.findRecentForCard("user-a", "biz-1", CARD_X, NOW)).toBeNull();
  });

  it("does not warn about a scan that was not added", async () => {
    const { store } = openQueue();
    await store.enqueue(newScan({ clientKey: "k1", qrId: CARD_X, scannedAt: isoAt(NOW - MINUTE) }));
    await store.markNotAdded("user-a", "k1", "limit_reached");

    expect(await store.findRecentForCard("user-a", "biz-1", CARD_X, NOW)).toBeNull();
  });
});

describe("storage that cannot be read", () => {
  it("reads a damaged queue as empty, reports it, and saves again over it", async () => {
    const { store, storage, events } = openQueue();
    await storage.setItem(queueStorageKey("user-a"), "{ this is not a queue");

    expect(await store.list("user-a")).toEqual([]);
    expect(events).toMatchObject([{ kind: "corrupt", userId: "user-a" }]);

    await store.enqueue(newScan({ clientKey: "k2" }));
    expect((await store.list("user-a")).map((s) => s.clientKey)).toEqual(["k2"]);
  });

  it("reads a damaged ciphertext as empty without throwing", async () => {
    const { store, dataItems } = openQueue();
    await store.enqueue(newScan({ clientKey: "k1" }));
    dataItems.set(queueStorageKey("user-a"), "v2:00:not-hex-at-all");

    expect(await store.list("user-a")).toEqual([]);
  });

  it("reads a store that throws as an empty queue and reports it", async () => {
    const events: QueueStorageEvent[] = [];
    const throwing = createQueueStore({
      storage: {
        getItem: async () => {
          throw new Error("keychain locked");
        },
        setItem: async () => {},
        removeItem: async () => {},
      },
      report: (e) => events.push(e),
    });

    expect(await throwing.list("user-a")).toEqual([]);
    expect(events).toMatchObject([{ kind: "unreadable", userId: "user-a" }]);
  });

  it("never overwrites a queue it could not read when saving a new scan", async () => {
    const writes: string[] = [];
    const throwing = createQueueStore({
      storage: {
        getItem: async () => {
          throw new Error("keychain locked");
        },
        setItem: async (_k, v) => {
          writes.push(v);
        },
        removeItem: async () => {},
      },
    });

    const refusal = await throwing.enqueue(newScan()).catch((e) => e);

    expect(refusal.code).toBe("STORAGE_UNREADABLE");
    expect(writes).toEqual([]);
  });

  it("keeps the readable scans when one stored entry is damaged", async () => {
    const events: QueueStorageEvent[] = [];
    const good = {
      clientKey: "good",
      userId: "user-a",
      businessId: "biz-1",
      qrId: CARD_X,
      action: "stamp",
      scannedAt: isoAt(NOW),
      status: "waiting",
      attempts: 0,
    };
    const memory = new Map<string, string>([
      [queueStorageKey("user-a"), JSON.stringify({ v: 1, scans: [good, { clientKey: "", qrId: 5 }] })],
    ]);
    const store = createQueueStore({
      storage: {
        getItem: async (k) => memory.get(k) ?? null,
        setItem: async (k, v) => void memory.set(k, v),
        removeItem: async (k) => void memory.delete(k),
      },
      report: (e) => events.push(e),
    });

    expect((await store.list("user-a")).map((s) => s.clientKey)).toEqual(["good"]);
    expect(events).toMatchObject([{ kind: "corrupt", dropped: 1 }]);
  });

  it("drops a stored scan whose card id is not a card id, and reports it", async () => {
    const events: QueueStorageEvent[] = [];
    const entry = (clientKey: string, qrId: string) => ({
      clientKey,
      userId: "user-a",
      businessId: "biz-1",
      qrId,
      action: "stamp",
      scannedAt: isoAt(NOW),
      status: "waiting",
      attempts: 0,
    });
    const memory = new Map<string, string>([
      [
        queueStorageKey("user-a"),
        JSON.stringify({ v: 1, scans: [entry("good", CARD_X), entry("bad", "../../admin/users")] }),
      ],
    ]);
    const store = createQueueStore({
      storage: {
        getItem: async (k) => memory.get(k) ?? null,
        setItem: async (k, v) => void memory.set(k, v),
        removeItem: async (k) => void memory.delete(k),
      },
      report: (e) => events.push(e),
    });

    expect((await store.list("user-a")).map((s) => s.clientKey)).toEqual(["good"]);
    expect(events).toMatchObject([{ kind: "corrupt", dropped: 1 }]);
  });

  it("reads a queue written by a newer format as empty rather than guessing", async () => {
    const events: QueueStorageEvent[] = [];
    const plain = createQueueStore({
      storage: {
        getItem: async () => JSON.stringify({ v: 2, scans: [] }),
        setItem: async () => {},
        removeItem: async () => {},
      },
      report: (e) => events.push(e),
    });

    expect(await plain.list("user-a")).toEqual([]);
    expect(events).toMatchObject([{ kind: "corrupt" }]);
  });
});

describe("clearing an employee's queue", () => {
  it("also removes the copy kept aside and the key, when the queue had become unreadable and looked empty", async () => {
    const { store, keyItems, dataItems } = openQueue();
    await store.enqueue(newScan({ clientKey: "k1" }));
    // The key is lost: the queue reads as empty, and the next save keeps the unreadable value aside.
    keyItems.clear();
    expect(await store.list("user-a")).toEqual([]);
    await store.enqueue(newScan({ clientKey: "k2" }));
    expect([...dataItems.keys()].some((name) => name.endsWith(".unreadable"))).toBe(true);

    await store.clear("user-a");

    expect(dataItems.size).toBe(0);
    expect(keyItems.size).toBe(0);
  });
});
