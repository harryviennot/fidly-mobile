import { describe, expect, it } from "bun:test";

import { drain } from "./drain";
import { HOUR, NOW, createFakePhone, isoAt, newScan, refused } from "./fake-phone";
import { BACKGROUND_MAX_PAUSE_MS, runBackgroundSend } from "./background-run";
import { createQueueStore } from "./queue-store";
import type { QueuedScan } from "./types";
import { unreachableError } from "../../api/errors";

function setup() {
  const phone = createFakePhone();
  const store = createQueueStore({ storage: phone.storage });
  const attempts: string[] = [];
  const answers: Record<string, unknown[]> = {};
  const reminders: { remaining: number }[] = [];
  const cancelled: number[] = [];
  const pauses: (number | undefined)[] = [];
  const session = { userId: "user-a" as string | null };

  const send = async (scan: QueuedScan) => {
    attempts.push(scan.clientKey);
    const next = answers[scan.clientKey]?.shift();
    if (next instanceof Error) throw next;
    return { replayed: false };
  };

  const run = () =>
    runBackgroundSend({
      getUserId: async () => session.userId,
      store,
      send,
      now: () => NOW,
      sleep: async () => {},
      drain: (deps) => {
        pauses.push(deps.maxPauseMs);
        return drain(deps);
      },
      reminders: {
        reschedule: async (waiting) => void reminders.push({ remaining: waiting.length }),
        cancelAll: async () => void cancelled.push(1),
      },
    });

  return { store, attempts, answers, reminders, cancelled, pauses, session, run };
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

  it("only sits through a short rate-limit wait, so the system does not kill the run mid-sleep", async () => {
    const t = setup();
    await t.store.enqueue(newScan({ clientKey: "a" }));

    await t.run();

    expect(t.pauses).toEqual([BACKGROUND_MAX_PAUSE_MS]);
    expect(BACKGROUND_MAX_PAUSE_MS).toBeLessThanOrEqual(30_000);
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
