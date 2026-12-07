import { describe, expect, it } from "bun:test";

import { actionsFor, performActions, type QueueAction, type QueueEffects } from "./triggers";

const online = { online: true, ready: true };
const kinds = (actions: QueueAction[]) => actions.map((a) => a.kind);

describe("what the queue does when something happens", () => {
  it.each([
    ["the session is ready", { kind: "session_ready" }],
    ["the connection returns", { kind: "reconnect" }],
    ["the app comes to the foreground", { kind: "foreground" }],
  ] as const)("sends what is waiting when %s", (_name, event) => {
    expect(actionsFor(event, online)).toEqual([{ kind: "run" }]);
  });

  it("re-reads the queue and then schedules the reminders when the app goes to the background", () => {
    // The reminders are planned from the list, so the list is read first.
    expect(kinds(actionsFor({ kind: "background" }, online))).toEqual(["refresh", "reschedule_reminders"]);
  });

  it("tries again on a retry tick while online, and does nothing while offline", () => {
    expect(actionsFor({ kind: "retry_tick" }, online)).toEqual([{ kind: "run" }]);
    expect(actionsFor({ kind: "retry_tick" }, { online: false, ready: true })).toEqual([]);
  });

  it("registers the background task while scans wait and unregisters it when none do", () => {
    expect(actionsFor({ kind: "queue_changed", waiting: 3 }, online)).toEqual([{ kind: "sync_task", hasWaiting: true }]);
    expect(actionsFor({ kind: "queue_changed", waiting: 0 }, online)).toEqual([{ kind: "sync_task", hasWaiting: false }]);
  });

  it("leaves the task alone until the queue has been read, so a restart does not unregister it", () => {
    expect(actionsFor({ kind: "queue_changed", waiting: 0 }, { online: true, ready: false })).toEqual([]);
  });

  it("cancels the reminders and unregisters the task once the queue is emptied", () => {
    expect(actionsFor({ kind: "queue_emptied" }, online)).toEqual([
      { kind: "cancel_reminders" },
      { kind: "sync_task", hasWaiting: false },
    ]);
  });
});

describe("carrying the actions out", () => {
  function effects() {
    const log: string[] = [];
    const record =
      (name: string) =>
      async (...args: unknown[]) => {
        log.push([name, ...args].join(":"));
      };
    const all: QueueEffects = {
      run: record("run"),
      refresh: record("refresh"),
      rescheduleReminders: record("reschedule"),
      cancelReminders: record("cancel"),
      syncTask: record("sync"),
    };
    return { log, all };
  }

  it("runs them in order, each one finishing before the next starts", async () => {
    const { log, all } = effects();
    all.refresh = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      log.push("refresh");
    };

    await performActions(actionsFor({ kind: "background" }, online), all);

    expect(log).toEqual(["refresh", "reschedule"]);
  });

  it("hands the task its waiting flag", async () => {
    const { log, all } = effects();

    await performActions(actionsFor({ kind: "queue_changed", waiting: 2 }, online), all);

    expect(log).toEqual(["sync:true"]);
  });

  it("keeps going when one effect fails, so a notification problem cannot stop a send", async () => {
    const { log, all } = effects();
    all.cancelReminders = async () => {
      throw new Error("notifications unavailable");
    };

    await performActions(actionsFor({ kind: "queue_emptied" }, online), all);

    expect(log).toEqual(["sync:false"]);
  });
});
