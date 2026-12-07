import { describe, expect, it } from "bun:test";

import { drain } from "./drain";
import { HOUR, NOW, createFakePhone, isoAt, newScan, refused } from "../fake-phone";
import { runBackgroundSend } from "./background-run";
import { createQueueStore } from "../queue/queue-store";
import type { QueuedScan } from "../queue/types";
import { unreachableError } from "../../../api/errors";

function setup() {
  const phone = createFakePhone();
  const store = createQueueStore({ storage: phone.storage });
  const attempts: string[] = [];
  const answers: Record<string, unknown[]> = {};
  const reminders: { remaining: number }[] = [];
  const cancelled: number[] = [];
  const unregistered: number[] = [];
  const sleeps: number[] = [];
  const session = { userId: "user-a" as string | null, afterSend: () => {} };

  const send = async (scan: QueuedScan) => {
    attempts.push(scan.clientKey);
    const next = answers[scan.clientKey]?.shift();
    session.afterSend();
    if (next instanceof Error) throw next;
    return { replayed: false };
  };

  const run = () =>
    runBackgroundSend({
      getUserId: async () => session.userId,
      store,
      send,
      now: () => NOW,
      sleep: async (ms) => void sleeps.push(ms),
      drain,
      reminders: {
        reschedule: async (waiting) => void reminders.push({ remaining: waiting.length }),
        cancelAll: async () => void cancelled.push(1),
      },
      unregisterTask: async () => void unregistered.push(1),
    });

  return { store, attempts, answers, reminders, cancelled, unregistered, sleeps, session, run };
}

describe("a background run with scans waiting", () => {
  it("sends them through the same loop and cancels the reminders once the queue is empty", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a", scannedAt: isoAt(NOW - 2 * HOUR) }));
    await t.store.enqueue(newScan({ clientKey: "b", scannedAt: isoAt(NOW - HOUR) }));

    const outcome = await t.run();

    expect(outcome).toBe("success");
    expect(t.attempts).toEqual(["a", "b"]);
    expect(t.cancelled).toEqual([1]);
    expect(t.reminders).toEqual([]);
  });

  it("unregisters the task when the run empties the queue, and not while scans still wait", async () => {
    const emptied = setup();
    await emptied.store.enqueue(newScan({ clientKey: "a" }));
    await emptied.run();
    expect(emptied.unregistered).toEqual([1]);

    const waiting = setup();
    await waiting.store.enqueue(newScan({ clientKey: "a" }));
    waiting.answers.a = [refused(503)];
    await waiting.run();
    expect(waiting.unregistered).toEqual([]);
  });

  it("waits out a short rate limit but gives the turn back instead of sleeping through a long one", async () => {
    const short = setup();
    await short.store.enqueue(newScan({ clientKey: "a" }));
    short.answers.a = [refused(429, undefined, 5_000)];
    await short.run();
    expect(short.sleeps).toEqual([5_000]);
    expect(short.attempts).toEqual(["a", "a"]);

    const long = setup();
    await long.store.enqueue(newScan({ clientKey: "a" }));
    long.answers.a = [refused(429, undefined, 10 * 60_000)];
    const outcome = await long.run();
    expect(outcome).toBe("success");
    expect(long.sleeps).toEqual([]);
    expect(long.attempts).toEqual(["a"]);
    expect(long.reminders).toEqual([{ remaining: 1 }]);
  });

  it("stops when another employee signs in mid-run, and sends nothing more with that session", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a", scannedAt: isoAt(NOW - 2 * HOUR) }));
    await t.store.enqueue(newScan({ clientKey: "b", scannedAt: isoAt(NOW - HOUR) }));
    t.session.afterSend = () => {
      t.session.userId = "user-b";
    };

    await t.run();

    expect(t.attempts).toEqual(["a"]);
    expect(t.unregistered).toEqual([]);
  });

  it("reschedules the reminders for what is still waiting after a server problem", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a" }));
    await t.store.enqueue(newScan({ clientKey: "b" }));
    t.answers.a = [refused(503)];

    const outcome = await t.run();

    expect(outcome).toBe("success");
    expect(t.reminders).toEqual([{ remaining: 2 }]);
    expect(t.cancelled).toEqual([]);
  });

  it("leaves the reminders alone when the phone has no connection", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a" }));
    t.answers.a = [unreachableError()];

    await t.run();

    expect(t.cancelled).toEqual([]);
  });

  it("does nothing when nobody is signed in", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a" }));
    t.session.userId = null;

    const outcome = await t.run();

    expect(outcome).toBe("success");
    expect(t.attempts).toEqual([]);
  });

  it("never sends another employee's scans", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "theirs", userId: "user-b" }));

    await t.run();

    expect(t.attempts).toEqual([]);
  });

  it("reports failure, not a crash, when reading the signed-in user throws", async () => {
    const t = setup();
    const outcome = await runBackgroundSend({
      getUserId: async () => {
        throw new Error("keychain locked");
      },
      store: t.store,
      send: async () => ({}),
      now: () => NOW,
      sleep: async () => {},
      drain,
      reminders: { reschedule: async () => {}, cancelAll: async () => {} },
      unregisterTask: async () => {},
    });

    expect(outcome).toBe("failed");
  });

  it("does not send while the foreground loop is sending", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a" }));
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const foreground = drain({
      store: t.store,
      userId: "user-a",
      send: async (scan) => {
        t.attempts.push(`foreground:${scan.clientKey}`);
        await gate;
        return {};
      },
      isScanActive: () => false,
      isOwnerSignedIn: () => true,
      now: () => NOW,
      sleep: async () => {},
    });
    await Promise.resolve();
    await Promise.resolve();

    const outcome = await t.run();
    release();
    await foreground;

    expect(outcome).toBe("success");
    expect(t.attempts).toEqual(["foreground:a"]);
  });
});
