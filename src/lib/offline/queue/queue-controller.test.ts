import { describe, expect, it } from "bun:test";

import { QUEUE_LIMIT } from "../constants";
import { CARD_X, CARD_Y, HOUR, MINUTE, NOW, createFakePhone, isoAt, newScan, refused } from "../fake-phone";
import {
  SENT_FLASH_MS,
  createQueueController,
  shouldRetryLater,
  type OfflineQueueState,
} from "./queue-controller";
import { serializeQueue } from "./queue-format";
import { createQueueStore, queueStorageKey } from "./queue-store";
import type { QueuedScan } from "./types";
import { unreachableError } from "../../../api/errors";

/** What a screen hands the queue: a scan without its employee, who is the controller's. */
function screenScan(overrides: Partial<ReturnType<typeof newScan>> = {}) {
  const { userId: _userId, ...scan } = newScan(overrides);
  return scan;
}

function setup(
  userId = "user-a",
  phone = createFakePhone(),
  options: {
    sleep?: (ms: number) => Promise<void>;
    canSend?: () => boolean;
    /** Whoever is signed in on the phone at the moment a scan goes out. */
    session?: { userId: string };
  } = {},
) {
  const store = createQueueStore({ storage: phone.storage });
  const attempts: string[] = [];
  const sentWith: string[] = [];
  const answers: Record<string, unknown[]> = {};
  const timers: { ms: number; fn: () => void; cancelled: boolean }[] = [];
  const emptied: number[] = [];
  const states: OfflineQueueState[] = [];

  const send = async (scan: QueuedScan) => {
    attempts.push(scan.clientKey);
    sentWith.push(options.session?.userId ?? userId);
    const next = answers[scan.clientKey]?.shift();
    if (next instanceof Error) throw next;
    return next ?? { replayed: false };
  };

  const controller = createQueueController({
    store,
    userId,
    send,
    now: () => NOW,
    sleep: options.sleep ?? (async () => {}),
    canSend: options.canSend,
    after: (ms, fn) => {
      const timer = { ms, fn, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    onEmptied: () => void emptied.push(1),
  });
  controller.subscribe(() => states.push(controller.getState()));

  const fireTimers = () => timers.filter((t) => !t.cancelled).forEach((t) => t.fn());

  return { phone, store, controller, attempts, sentWith, answers, timers, emptied, states, fireTimers };
}

describe("saving a scan while offline", () => {
  it("puts it on the waiting list and says how many are waiting", async () => {
    const t = setup();

    const first = await t.controller.save(screenScan({ clientKey: "a" }));
    const second = await t.controller.save(screenScan({ clientKey: "b" }));

    expect(first).toEqual({ ok: true, added: true, waiting: 1 });
    expect(second).toEqual({ ok: true, added: true, waiting: 2 });
    expect(t.controller.getState().waiting.map((s) => s.clientKey)).toEqual(["a", "b"]);
  });

  it("saves under the signed-in employee, whatever the screen sent", async () => {
    const t = setup("user-a");

    await t.controller.save({ ...screenScan({ clientKey: "a" }), userId: "someone-else" } as never);

    expect((await t.store.list("user-a")).map((s) => s.clientKey)).toEqual(["a"]);
    expect(await t.store.list("someone-else")).toEqual([]);
  });

  it("does not count a scan twice when the same key is saved again", async () => {
    const t = setup();
    await t.controller.save(screenScan({ clientKey: "same" }));

    const again = await t.controller.save(screenScan({ clientKey: "same" }));

    expect(again).toEqual({ ok: true, added: false, waiting: 1 });
  });

  it("refuses the 201st waiting scan with a reason the screen can show", async () => {
    const t = setup();
    // Written in one go: 200 encrypted saves in a row is slow and proves nothing more.
    const held: QueuedScan[] = Array.from({ length: QUEUE_LIMIT }, (_, i) => ({
      ...newScan({ clientKey: `k${i}` }),
      status: "waiting",
      attempts: 0,
    }));
    await t.phone.storage.setItem(queueStorageKey("user-a"), serializeQueue(held));

    const refusedScan = await t.controller.save(screenScan({ clientKey: "one-too-many" }));

    expect(refusedScan).toEqual({ ok: false, reason: "queue_full" });
  });

  it("reports a phone that could not store the scan, without throwing at the screen", async () => {
    const t = setup();
    t.phone.faults.failWrites = true;

    const result = await t.controller.save(screenScan({ clientKey: "a" }));

    expect(result).toEqual({ ok: false, reason: "storage" });
  });
});

describe("a card scanned twice in a few minutes", () => {
  it("finds the waiting scan for the same card, so the screen can warn before a double save", async () => {
    const t = setup();
    await t.controller.save(screenScan({ clientKey: "a", businessId: "biz-1", qrId: CARD_X, scannedAt: isoAt(NOW - 4 * MINUTE) }));

    const found = await t.controller.findRecentForCard("biz-1", CARD_X);

    expect(found?.clientKey).toBe("a");
    expect(await t.controller.findRecentForCard("biz-1", CARD_Y)).toBeNull();
    expect(await t.controller.findRecentForCard("biz-2", CARD_X)).toBeNull();
  });

  it("stops warning once the earlier scan is more than ten minutes old", async () => {
    const t = setup();
    await t.controller.save(screenScan({ clientKey: "a", qrId: CARD_X, scannedAt: isoAt(NOW - 11 * MINUTE) }));

    expect(await t.controller.findRecentForCard("biz-1", CARD_X)).toBeNull();
  });
});

describe("sending what is waiting", () => {
  it("sends oldest first, ticks the count down, and ends on a sent count that folds away", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "late", scannedAt: isoAt(NOW - HOUR) }));
    await t.store.enqueue(newScan({ clientKey: "early", scannedAt: isoAt(NOW - 3 * HOUR) }));
    await t.store.enqueue(newScan({ clientKey: "mid", scannedAt: isoAt(NOW - 2 * HOUR) }));
    await t.controller.refresh();

    const result = await t.controller.run();

    expect(result.status).toBe("empty");
    expect(t.attempts).toEqual(["early", "mid", "late"]);
    const counts = t.states
      .map((s) => s.progress?.remaining)
      .filter((r): r is number => r !== undefined)
      .filter((r, i, all) => i === 0 || r !== all[i - 1]);
    expect(counts).toEqual([3, 2, 1, 0]);
    expect(t.controller.getState()).toMatchObject({ waiting: [], progress: null, sentFlash: 3 });

    // The "3 sent" line stands for two seconds, then the strip folds away.
    const fold = t.timers.find((x) => x.ms === SENT_FLASH_MS);
    expect(fold).toBeDefined();
    t.fireTimers();
    expect(t.controller.getState().sentFlash).toBeNull();
  });

  it("tells the reminders to stand down once the queue is empty, and not before", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a" }));
    await t.store.enqueue(newScan({ clientKey: "b" }));
    t.answers.b = [unreachableError()];
    await t.controller.refresh();

    await t.controller.run();
    expect(t.emptied).toEqual([]);

    await t.controller.run();
    expect(t.emptied).toEqual([1]);
  });

  it("keeps a scan the server refused on the list as not added, and does not flash a sent count for it", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "gone" }));
    t.answers.gone = [refused(404)];
    await t.controller.refresh();

    await t.controller.run();

    const state = t.controller.getState();
    expect(state.waiting).toEqual([]);
    expect(state.notAdded.map((s) => [s.clientKey, s.reason])).toEqual([["gone", "card_not_found"]]);
    expect(state.sentFlash).toBeNull();
    // Nothing is waiting any more, so nothing needs a reminder.
    expect(t.emptied).toEqual([1]);
  });

  it("does not send while a scan screen is open, and sends by itself when the last one closes", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a" }));
    await t.controller.refresh();

    const close = t.controller.scanScreenOpened();
    const paused = await t.controller.run();
    expect(paused.status).toBe("scan_active");
    expect(t.attempts).toEqual([]);

    close();
    await t.controller.idle();

    expect(t.attempts).toEqual(["a"]);
    expect(t.controller.getState().waiting).toEqual([]);
  });

  it("keeps sending paused until every open scan screen has closed", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a" }));
    await t.controller.refresh();

    const closeFirst = t.controller.scanScreenOpened();
    const closeSecond = t.controller.scanScreenOpened();
    closeFirst();
    await t.controller.idle();
    expect(t.attempts).toEqual([]);

    closeSecond();
    await t.controller.idle();
    expect(t.attempts).toEqual(["a"]);
  });

  it("does not send the same scan twice when two triggers fire together", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a" }));
    await t.controller.refresh();

    await Promise.all([t.controller.run(), t.controller.run()]);

    expect(t.attempts).toEqual(["a"]);
  });

  it("remembers how the last run ended, for the retry timer", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a" }));
    t.answers.a = [refused(503)];
    await t.controller.refresh();

    await t.controller.run();

    expect(t.controller.getState().lastEnd).toBe("retry_later");
    expect(t.controller.getState().waiting[0].note).toBe("server");
  });
});

describe("when to try again by itself", () => {
  it("is while the last run left scans on a server problem and the phone is online", () => {
    expect(shouldRetryLater({ lastEnd: "retry_later", online: true, waiting: 2 })).toBe(true);
  });

  it.each([
    [{ lastEnd: "retry_later", online: false, waiting: 2 }, "the phone is offline: reconnecting retriggers"],
    [{ lastEnd: "scan_active", online: true, waiting: 2 }, "a scan screen closing retriggers"],
    [{ lastEnd: "offline", online: true, waiting: 2 }, "reconnecting retriggers"],
    [{ lastEnd: "empty", online: true, waiting: 0 }, "nothing is waiting"],
    [{ lastEnd: null, online: true, waiting: 2 }, "no run has ended yet"],
    [{ lastEnd: "retry_later", online: true, waiting: 0 }, "nothing is left to send"],
  ] as const)("is not needed when %j (%s)", (input) => {
    expect(shouldRetryLater(input)).toBe(false);
  });
});

describe("leaving, removing and sharing the phone", () => {
  it("removes a not-added scan the employee dismissed", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "gone" }));
    t.answers.gone = [refused(404)];
    await t.controller.refresh();
    await t.controller.run();

    await t.controller.remove("gone");

    expect(t.controller.getState().notAdded).toEqual([]);
    expect(await t.store.list("user-a")).toEqual([]);
  });

  it("deletes everything the employee saved when they sign out, and stops the reminders", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "waiting" }));
    await t.store.enqueue(newScan({ clientKey: "dead" }));
    t.answers.dead = [refused(404)];
    await t.controller.refresh();
    await t.controller.run();
    t.emptied.length = 0;

    await t.controller.clearForSignOut();

    expect(await t.store.list("user-a")).toEqual([]);
    expect(t.controller.getState()).toMatchObject({ waiting: [], notAdded: [], progress: null, sentFlash: null });
    expect(t.emptied).toEqual([1]);
  });

  it("never shows or sends another employee's scans on the same phone", async () => {
    const phone = createFakePhone();
    const a = setup("user-a", phone);
    const b = setup("user-b", phone);
    await a.controller.save(screenScan({ clientKey: "a-only" }));

    await b.controller.refresh();
    await b.controller.run();

    expect(b.controller.getState().waiting).toEqual([]);
    expect(b.attempts).toEqual([]);
    expect(a.controller.getState().waiting.map((s) => s.clientKey)).toEqual(["a-only"]);
  });
});

describe("holding sends until the phone can send", () => {
  it("sends nothing while it cannot, and keeps the scans for the run that follows", async () => {
    const gate = { open: false };
    const t = setup("user-a", createFakePhone(), { canSend: () => gate.open });
    await t.store.enqueue(newScan({ clientKey: "a" }));

    const held = await t.controller.run();
    expect(held.status).toBe("offline");
    expect(t.attempts).toEqual([]);
    expect(t.controller.getState().waiting).toHaveLength(1);

    gate.open = true;
    const sent = await t.controller.run();

    expect(sent.status).toBe("empty");
    expect(t.attempts).toEqual(["a"]);
  });
});

describe("an employee leaving while their run is in flight", () => {
  it("never sends their scan with the next employee's session, even from a run asleep on a rate limit", async () => {
    const session = { userId: "user-a" };
    let wake: () => void = () => {};
    const asleep = new Promise<void>((resolve) => {
      wake = resolve;
    });
    const a = setup("user-a", createFakePhone(), { sleep: () => asleep, session });
    await a.store.enqueue(newScan({ clientKey: "first", scannedAt: isoAt(NOW - HOUR) }));
    await a.store.enqueue(newScan({ clientKey: "second", scannedAt: isoAt(NOW - MINUTE) }));
    a.answers.first = [refused(429, undefined, 60_000)];

    // A's run sends the first scan, is told to wait, and falls asleep.
    const run = a.controller.run();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(a.attempts).toEqual(["first"]);

    // B signs in: the provider disposes A's controller and the sleep ends.
    session.userId = "user-b";
    a.controller.dispose();
    wake();
    const result = await run;

    expect(result.status).toBe("signed_out");
    // Nothing more went out, and the only send was made while A was signed in.
    expect(a.attempts).toEqual(["first"]);
    expect(a.sentWith).toEqual(["user-a"]);
    expect(await a.store.list("user-a")).toHaveLength(2);
  });

  it("ends the run at once instead of sleeping out the rate limit", async () => {
    const neverWakes = new Promise<void>(() => {});
    const t = setup("user-a", createFakePhone(), { sleep: () => neverWakes });
    await t.store.enqueue(newScan({ clientKey: "limited" }));
    t.answers.limited = [refused(429, undefined, 300_000)];

    const run = t.controller.run();
    await new Promise((resolve) => setTimeout(resolve, 20));
    t.controller.dispose();

    expect((await run).status).toBe("signed_out");
  });

  it("starts nothing once disposed", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a" }));
    t.controller.dispose();

    const result = await t.controller.run();

    expect(result.status).toBe("signed_out");
    expect(t.attempts).toEqual([]);
  });
});

describe("a lookup that misses a card with a scan waiting", () => {
  it("says so in the log, with counts and no ids, so a missing warning can be explained", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a", businessId: "biz-1", qrId: CARD_X }));
    await t.controller.refresh();
    const warnings: unknown[][] = [];
    const original = console.warn;
    console.warn = (...args: unknown[]) => void warnings.push(args);
    try {
      expect(await t.controller.findRecentForCard("biz-2", CARD_X)).toBeNull();
    } finally {
      console.warn = original;
    }

    expect(warnings).toHaveLength(1);
    expect(JSON.stringify(warnings[0])).toContain("sameCardOtherShop");
    expect(JSON.stringify(warnings[0])).not.toContain(CARD_X);
  });

  it("stays quiet for a card nobody scanned", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a", qrId: CARD_X }));
    const warnings: unknown[][] = [];
    const original = console.warn;
    console.warn = (...args: unknown[]) => void warnings.push(args);
    try {
      expect(await t.controller.findRecentForCard("biz-1", CARD_Y)).toBeNull();
    } finally {
      console.warn = original;
    }

    expect(warnings).toEqual([]);
  });
});

describe("a card with a scan waiting, scanned again online", () => {
  it("is found whatever the age of the waiting scan, and not once it was sent or refused", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "old", qrId: CARD_X, scannedAt: isoAt(NOW - 40 * HOUR) }));
    await t.controller.refresh();

    expect((await t.controller.findWaitingForCard("biz-1", CARD_X))?.clientKey).toBe("old");
    expect(await t.controller.findWaitingForCard("biz-1", CARD_Y)).toBeNull();

    t.answers.old = [refused(404)];
    await t.controller.run();

    expect(await t.controller.findWaitingForCard("biz-1", CARD_X)).toBeNull();
  });
});
