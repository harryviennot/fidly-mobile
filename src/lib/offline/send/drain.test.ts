import { describe, expect, it } from "bun:test";

import { MAX_PAUSES_PER_SCAN, MAX_PAUSE_MS } from "../constants";
import { drain, type DrainProgress } from "./drain";
import { DAY, HOUR, MINUTE, NOW, createFakePhone, isoAt, newScan, refused } from "../fake-phone";
import { createQueueStore } from "../queue/queue-store";
import type { QueuedScan } from "../queue/types";
import { timeoutError, unreachableError } from "../../../api/errors";

/**
 * A phone with a queue, a scripted server and a fake clock. `answers[key]` is
 * what the server says to that scan's next attempts, in order: an Error is
 * thrown, anything else is a 2xx body. A scan with no script is accepted.
 */
function setup() {
  const phone = createFakePhone();
  const store = createQueueStore({ storage: phone.storage });
  const attempts: string[] = [];
  const sleeps: number[] = [];
  const progress: DrainProgress[] = [];
  const answers: Record<string, unknown[]> = {};
  const seen: QueuedScan[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const flags = { scanOpen: false, ownerSignedIn: true, afterSend: (_scan: QueuedScan) => {} };

  const send = async (scan: QueuedScan) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    attempts.push(scan.clientKey);
    seen.push(scan);
    await Promise.resolve();
    inFlight -= 1;
    flags.afterSend(scan);
    const next = answers[scan.clientKey]?.shift();
    if (next instanceof Error) throw next;
    return next ?? { replayed: false };
  };

  const run = (overrides: Partial<Parameters<typeof drain>[0]> = {}) =>
    drain({
      store,
      userId: "user-a",
      send,
      isScanActive: () => flags.scanOpen,
      isOwnerSignedIn: () => flags.ownerSignedIn,
      now: () => NOW,
      sleep: async (ms) => void sleeps.push(ms),
      onProgress: (p) => void progress.push(p),
      ...overrides,
    });

  return { store, attempts, sleeps, progress, answers, seen, flags, run, maxInFlight: () => maxInFlight };
}

const keys = async (store: ReturnType<typeof setup>["store"], userId = "user-a") =>
  (await store.list(userId)).map((s) => s.clientKey);

describe("sending only while the queue's owner is signed in", () => {
  it("stops before the next scan when another employee has signed in, and sends nothing of the owner's with that session", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "first", scannedAt: isoAt(NOW - 2 * HOUR) }));
    await t.store.enqueue(newScan({ clientKey: "second", scannedAt: isoAt(NOW - HOUR) }));
    t.flags.afterSend = () => {
      t.flags.ownerSignedIn = false;
    };

    const result = await t.run();

    expect(result.status).toBe("signed_out");
    expect(t.attempts).toEqual(["first"]);
    expect(await keys(t.store)).toEqual(["second"]);
  });

  it("checks before the very first scan too", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "only" }));
    t.flags.ownerSignedIn = false;

    const result = await t.run();

    expect(result.status).toBe("signed_out");
    expect(t.attempts).toEqual([]);
  });

  it("accepts an answer that takes a moment, such as reading the stored session", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a" }));
    await t.store.enqueue(newScan({ clientKey: "b", scannedAt: isoAt(NOW + MINUTE) }));
    let asked = 0;

    const result = await t.run({
      isOwnerSignedIn: async () => {
        asked += 1;
        return asked < 2;
      },
    });

    expect(result.status).toBe("signed_out");
    expect(t.attempts).toEqual(["a"]);
  });

  it("checks again after waiting out a rate limit", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "limited" }));
    t.answers.limited = [refused(429, undefined, 5_000)];

    const result = await t.run({
      sleep: async () => {
        t.flags.ownerSignedIn = false;
      },
    });

    expect(result.status).toBe("signed_out");
    expect(t.attempts).toEqual(["limited"]);
  });
});

describe("sending what was saved offline", () => {
  it("removes a scan that timed out and was saved, once the server answers replayed", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "timed-out" }));
    t.answers["timed-out"] = [{ replayed: true }];

    const result = await t.run();

    expect(result).toEqual({ status: "empty", sent: 1, notAdded: 0, remaining: 0 });
    expect(await t.store.list("user-a")).toEqual([]);
  });

  it("sends oldest first, one at a time, with the key and time it was saved under", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "third", scannedAt: isoAt(NOW - MINUTE) }));
    await t.store.enqueue(newScan({ clientKey: "first", scannedAt: isoAt(NOW - 3 * HOUR) }));
    await t.store.enqueue(newScan({ clientKey: "second", scannedAt: isoAt(NOW - HOUR) }));

    await t.run();

    expect(t.attempts).toEqual(["first", "second", "third"]);
    expect(t.maxInFlight()).toBe(1);
    expect(t.seen[0]).toMatchObject({ clientKey: "first", scannedAt: isoAt(NOW - 3 * HOUR) });
  });

  it("does nothing for an empty queue", async () => {
    const t = setup();

    const result = await t.run();

    expect(result).toEqual({ status: "empty", sent: 0, notAdded: 0, remaining: 0 });
    expect(t.attempts).toEqual([]);
    expect(t.progress).toEqual([]);
  });

  it("never sends a scan older than seven days, and still sends the others", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "stale", scannedAt: isoAt(NOW - 7 * DAY - MINUTE) }));
    await t.store.enqueue(newScan({ clientKey: "fresh", scannedAt: isoAt(NOW - 6 * DAY) }));

    const result = await t.run();

    expect(t.attempts).toEqual(["fresh"]);
    expect(result).toMatchObject({ status: "empty", sent: 1, notAdded: 1, remaining: 0 });
    expect(await t.store.list("user-a")).toMatchObject([{ clientKey: "stale", status: "not_added", reason: "too_old" }]);
  });

  it("only sends the signed-in employee's scans", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a1", userId: "user-a" }));
    await t.store.enqueue(newScan({ clientKey: "b1", userId: "user-b" }));

    await t.run({ userId: "user-b" });

    expect(t.attempts).toEqual(["b1"]);
    expect(await keys(t.store, "user-a")).toEqual(["a1"]);
  });
});

describe("what the server answers", () => {
  it("keeps a refused scan with its reason and goes on to the next", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "capped", scannedAt: isoAt(NOW - 2 * HOUR) }));
    await t.store.enqueue(newScan({ clientKey: "fine", scannedAt: isoAt(NOW - HOUR) }));
    t.answers.capped = [refused(409, "EARNING_CAP_REACHED")];

    const result = await t.run();

    expect(result).toMatchObject({ status: "empty", sent: 1, notAdded: 1 });
    expect(await t.store.list("user-a")).toMatchObject([
      { clientKey: "capped", status: "not_added", reason: "limit_reached" },
    ]);
  });

  it("keeps a scan waiting with a note after a server error, and tries it again next time", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1" }));
    t.answers.k1 = [refused(503)];

    const first = await t.run();
    expect(first).toMatchObject({ status: "retry_later", sent: 0, remaining: 1 });
    expect(await t.store.list("user-a")).toMatchObject([{ status: "waiting", note: "server", attempts: 1 }]);

    const second = await t.run();
    expect(second).toMatchObject({ status: "empty", sent: 1, remaining: 0 });
    expect(t.attempts).toEqual(["k1", "k1"]);
    expect(t.seen[1].clientKey).toBe(t.seen[0].clientKey);
  });

  it.each([
    ["a timeout", timeoutError(), "timeout"],
    ["a refused sign-in", refused(401), "session"],
    ["a paused member", refused(403, "MEMBER_PAUSED"), "member_paused"],
  ])("keeps the scan waiting after %s", async (_label, error, note) => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1" }));
    t.answers.k1 = [error];

    const result = await t.run();

    expect(result).toMatchObject({ status: "retry_later", remaining: 1 });
    expect(await t.store.list("user-a")).toMatchObject([{ status: "waiting", note }]);
  });

  it("stops asking the same shop after a failure, but still tries another shop", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a-1", businessId: "biz-1", scannedAt: isoAt(NOW - 3 * HOUR) }));
    await t.store.enqueue(newScan({ clientKey: "a-2", businessId: "biz-1", scannedAt: isoAt(NOW - 2 * HOUR) }));
    await t.store.enqueue(newScan({ clientKey: "b-1", businessId: "biz-2", scannedAt: isoAt(NOW - HOUR) }));
    t.answers["a-1"] = [refused(403, "BILLING_REQUIRED")];

    const result = await t.run();

    expect(t.attempts).toEqual(["a-1", "b-1"]);
    expect(result).toMatchObject({ status: "retry_later", sent: 1, remaining: 2 });
  });

  it("stops the whole send when the phone has no connection and keeps every scan", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1", scannedAt: isoAt(NOW - 2 * HOUR) }));
    await t.store.enqueue(newScan({ clientKey: "k2", scannedAt: isoAt(NOW - HOUR) }));
    t.answers.k1 = [unreachableError()];

    const result = await t.run();

    expect(t.attempts).toEqual(["k1"]);
    expect(result).toMatchObject({ status: "offline", sent: 0, remaining: 2 });
    expect(await t.store.list("user-a")).toMatchObject([{ status: "waiting" }, { status: "waiting" }]);
  });
});

describe("a rate limit", () => {
  it("waits for Retry-After, then sends the same scan", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1" }));
    t.answers.k1 = [refused(429, undefined, 5_000)];

    const result = await t.run();

    expect(t.sleeps).toEqual([5_000]);
    expect(t.attempts).toEqual(["k1", "k1"]);
    expect(result).toMatchObject({ status: "empty", sent: 1 });
  });

  it("waits a minute when the server named no time", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1" }));
    t.answers.k1 = [refused(429)];

    await t.run();

    expect(t.sleeps).toEqual([60_000]);
  });

  it("gives up for now after the same scan is limited too many times in a row", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1" }));
    t.answers.k1 = Array.from({ length: MAX_PAUSES_PER_SCAN + 1 }, () => refused(429, undefined, 1_000));

    const result = await t.run();

    expect(t.sleeps).toHaveLength(MAX_PAUSES_PER_SCAN);
    expect(result).toMatchObject({ status: "retry_later", sent: 0, remaining: 1 });
    expect(await t.store.list("user-a")).toMatchObject([{ status: "waiting" }]);
  });

  it("does not sit through a wait longer than five minutes", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1" }));
    t.answers.k1 = [refused(429, undefined, MAX_PAUSE_MS + 1)];

    const result = await t.run();

    expect(t.sleeps).toEqual([]);
    expect(result).toMatchObject({ status: "retry_later", remaining: 1 });
  });

  it("ends a background run instead of waiting past the time it was given", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1" }));
    t.answers.k1 = [refused(429, undefined, 20_000)];

    const result = await t.run({ maxPauseMs: 10_000 });

    expect(t.sleeps).toEqual([]);
    expect(result).toMatchObject({ status: "retry_later", remaining: 1 });
  });

  it("does not send after the wait if a scan screen opened during it", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1" }));
    t.answers.k1 = [refused(429, undefined, 5_000)];

    const result = await t.run({
      sleep: async (ms) => {
        t.sleeps.push(ms);
        t.flags.scanOpen = true;
      },
    });

    expect(t.attempts).toEqual(["k1"]);
    expect(result).toMatchObject({ status: "scan_active", remaining: 1 });
  });
});

describe("while an employee is scanning", () => {
  it("does not start when a scan screen is already open", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1" }));
    t.flags.scanOpen = true;

    const result = await t.run();

    expect(t.attempts).toEqual([]);
    expect(result).toMatchObject({ status: "scan_active", remaining: 1 });
  });

  it("pauses when a scan screen opens mid-send and picks up where it stopped", async () => {
    const t = setup();
    for (let i = 1; i <= 5; i += 1) {
      await t.store.enqueue(newScan({ clientKey: `k${i}`, scannedAt: isoAt(NOW - (6 - i) * HOUR) }));
    }
    t.flags.afterSend = (scan) => {
      if (scan.clientKey === "k2") t.flags.scanOpen = true;
    };

    const paused = await t.run();

    expect(paused).toMatchObject({ status: "scan_active", sent: 2, remaining: 3 });
    expect(await keys(t.store)).toEqual(["k3", "k4", "k5"]);

    t.flags.scanOpen = false;
    const resumed = await t.run();

    expect(resumed).toMatchObject({ status: "empty", sent: 3, remaining: 0 });
    expect(t.attempts).toEqual(["k1", "k2", "k3", "k4", "k5"]);
  });
});

describe("two senders at once", () => {
  it("lets the foreground and the background start together and sends each scan once", async () => {
    const t = setup();
    for (let i = 1; i <= 4; i += 1) {
      await t.store.enqueue(newScan({ clientKey: `k${i}`, scannedAt: isoAt(NOW - (5 - i) * HOUR) }));
    }

    const [foreground, background] = await Promise.all([t.run(), t.run()]);

    expect(background).toEqual({ status: "busy" });
    expect(foreground).toMatchObject({ status: "empty", sent: 4 });
    expect([...t.attempts].sort()).toEqual(["k1", "k2", "k3", "k4"]);
    expect(t.maxInFlight()).toBe(1);
  });

  it("is free again once a send has finished", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1" }));
    await t.run();
    await t.store.enqueue(newScan({ clientKey: "k2" }));

    const next = await t.run();

    expect(next).toMatchObject({ status: "empty", sent: 1 });
  });

  it("is free again after a send that crashed", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1" }));
    const broken = { ...t.store, expire: async () => Promise.reject(new Error("storage exploded")) };

    const crashed = await t.run({ store: broken });
    const next = await t.run();

    expect(crashed).toMatchObject({ status: "retry_later" });
    expect(next).toMatchObject({ status: "empty", sent: 1 });
  });
});

describe("the sending animation", () => {
  it("reports the count falling as scans go out or are refused", async () => {
    const t = setup();
    for (let i = 1; i <= 3; i += 1) {
      await t.store.enqueue(newScan({ clientKey: `k${i}`, scannedAt: isoAt(NOW - (4 - i) * HOUR) }));
    }
    t.answers.k2 = [refused(404)];

    await t.run();

    expect(t.progress).toEqual([
      { total: 3, sent: 0, notAdded: 0, remaining: 3 },
      { total: 3, sent: 1, notAdded: 0, remaining: 2 },
      { total: 3, sent: 1, notAdded: 1, remaining: 1 },
      { total: 3, sent: 2, notAdded: 1, remaining: 0 },
    ]);
  });
});

describe("a phone that cannot write its queue", () => {
  it("does not send the same scan again in a loop when it cannot record that it went out", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "k1" }));
    const failing = { ...t.store, remove: async () => Promise.reject(new Error("disk full")) };

    const result = await t.run({ store: failing });

    expect(t.attempts).toEqual(["k1"]);
    expect(result).toMatchObject({ status: "retry_later", remaining: 1 });
  });
});
