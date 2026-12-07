/**
 * One background run of the send loop: read who is signed in, send what that
 * employee has waiting through the same `drain` (and its lock) the foreground
 * uses, then settle the reminders. Native wiring lives in `background-task.ts`.
 */

import type { DrainDeps, DrainResult } from "./drain";
import type { QueueStore } from "../queue/queue-store";
import type { QueuedScan } from "../queue/types";

/** The longest rate-limit wait a background run sits through before giving the turn back. */
export const BACKGROUND_MAX_PAUSE_MS = 20_000;

export interface BackgroundSendDeps {
  /** The signed-in employee, or null when nobody is. */
  getUserId: () => Promise<string | null>;
  store: Pick<QueueStore, "list" | "remove" | "markNotAdded" | "noteRetry" | "expire">;
  send: (scan: QueuedScan) => Promise<unknown>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  drain: (deps: DrainDeps) => Promise<DrainResult>;
  reminders: {
    /** Scans are still waiting: keep their reminders in step with them. */
    reschedule: (waiting: QueuedScan[]) => Promise<void>;
    cancelAll: () => Promise<void>;
  };
  /** The queue is empty: this task has nothing left to do until a scan is saved. */
  unregisterTask: () => Promise<void>;
}

/** `failed` only when something threw; a run that found nothing to do is a success. */
export async function runBackgroundSend(deps: BackgroundSendDeps): Promise<"success" | "failed"> {
  try {
    const userId = await deps.getUserId();
    if (!userId) return "success";

    const result = await deps.drain({
      store: deps.store,
      userId,
      send: deps.send,
      // No scan screen can be open while the app runs in the background.
      isScanActive: () => false,
      // Re-read before every scan: another employee may have signed in since the run began.
      isOwnerSignedIn: async () => (await deps.getUserId()) === userId,
      now: deps.now,
      sleep: deps.sleep,
      maxPauseMs: BACKGROUND_MAX_PAUSE_MS,
    });

    if (result.status === "empty") {
      await deps.reminders.cancelAll();
      await deps.unregisterTask();
    } else if (result.status === "retry_later") {
      const waiting = (await deps.store.list(userId)).filter((scan) => scan.status === "waiting");
      await deps.reminders.reschedule(waiting);
    }
    // `busy`: the foreground is sending and owns the reminders. `offline` and `signed_out` changed nothing.
    return "success";
  } catch (error) {
    console.warn("[offline] background send failed:", error instanceof Error ? error.message : error);
    return "failed";
  }
}
