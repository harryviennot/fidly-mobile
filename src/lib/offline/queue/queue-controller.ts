/**
 * The offline queue as the app lives with it: one employee's saved scans, the
 * send loop's live progress, and the short "sent" moment after a run empties it.
 *
 * Pure and framework-free: the React provider owns the triggers (reconnect,
 * foreground, timers) and calls `run()`; this owns what a run does to the state
 * the screens read. The provider is a thin shell around `createQueueController`.
 */

import { drain, type DrainEnd, type DrainProgress, type DrainResult } from "../send/drain";
import { explainCardMiss } from "./card-scans";
import { DUPLICATE_WINDOW_MS } from "../constants";
import { OfflineQueueError, type QueueStore } from "./queue-store";
import type { NewQueuedScan, QueuedScan } from "./types";

/** How long the "N sent" line stays before the strip folds away. */
export const SENT_FLASH_MS = 2000;

/** How often to try again while the last run left scans waiting on a server problem. */
export const RETRY_INTERVAL_MS = 120_000;

export interface OfflineQueueState {
  /** The employee's scans that will be sent, oldest scan first. */
  waiting: QueuedScan[];
  /** Scans the server refused for good, waiting to be seen and removed. */
  notAdded: QueuedScan[];
  /** Set while a run is sending. */
  progress: DrainProgress | null;
  /** Scans sent by the runs that just emptied the queue, until the strip folds away. */
  sentFlash: number | null;
  /** How the last run ended. */
  lastEnd: DrainEnd | null;
}

export type SaveResult =
  | { ok: true; /** False when the same key was already saved. */ added: boolean; waiting: number }
  | { ok: false; reason: "queue_full" | "storage" | "invalid" };

export interface QueueControllerDeps {
  store: QueueStore;
  userId: string;
  send: (scan: QueuedScan) => Promise<unknown>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** Runs `fn` after `ms`; returns a canceller. */
  after: (ms: number, fn: () => void) => () => void;
  /** False while the phone cannot send (no connection, no real session): a run then ends `offline` without trying. */
  canSend?: () => boolean | Promise<boolean>;
  /** A run finished with nothing left waiting: the reminders are no longer needed. */
  onEmptied?: () => void;
}

export interface QueueController {
  getState(): OfflineQueueState;
  subscribe(listener: () => void): () => void;
  /** Re-reads the employee's scans from the phone. */
  refresh(): Promise<void>;
  /** Saves a scan for the signed-in employee. Never throws. */
  save(scan: Omit<NewQueuedScan, "userId">): Promise<SaveResult>;
  /** Forgets one scan (a not-added one the employee dismissed). Never throws. */
  remove(clientKey: string): Promise<void>;
  /** A waiting scan for this card saved in the last ten minutes, or null. */
  findRecentForCard(businessId: string, qrId: string): Promise<QueuedScan | null>;
  /** A waiting scan for this card of any age, or null. */
  findWaitingForCard(businessId: string, qrId: string): Promise<QueuedScan | null>;
  /** Deletes everything this employee saved, for sign-out. */
  clearForSignOut(): Promise<void>;
  /** Sends what is waiting. A second call while one is going returns `busy`. */
  run(): Promise<DrainResult>;
  /** A scan screen opened: sending pauses. The returned function is its close. */
  scanScreenOpened(): () => void;
  /** Resolves when no run started by a closing scan screen is still going. */
  idle(): Promise<void>;
  /** The employee is gone: ends a run in flight (even one asleep on a rate limit) and cancels timers. */
  dispose(): void;
}

export const EMPTY_QUEUE_STATE: OfflineQueueState = {
  waiting: [],
  notAdded: [],
  progress: null,
  sentFlash: null,
  lastEnd: null,
};

/** Whether the provider should schedule another run in `RETRY_INTERVAL_MS`. */
export function shouldRetryLater(input: { lastEnd: DrainEnd | null; online: boolean; waiting: number }): boolean {
  return input.lastEnd === "retry_later" && input.online && input.waiting > 0;
}

const sameScans = (a: QueuedScan[], b: QueuedScan[]) => JSON.stringify(a) === JSON.stringify(b);

export function createQueueController(deps: QueueControllerDeps): QueueController {
  const { store, userId, now, after } = deps;
  let state: OfflineQueueState = EMPTY_QUEUE_STATE;
  const listeners = new Set<() => void>();
  let openScanScreens = 0;
  let sentSinceEmpty = 0;
  let cancelFlash: (() => void) | null = null;
  const closing = new Set<Promise<unknown>>();
  let disposed = false;
  let abort: () => void = () => {};
  const aborted = new Promise<void>((resolve) => {
    abort = resolve;
  });
  // A rate-limit wait ends the moment the controller is disposed.
  const interruptibleSleep = (ms: number) => Promise.race([deps.sleep(ms), aborted]);

  function set(patch: Partial<OfflineQueueState>) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  }

  async function refresh() {
    const scans = await store.list(userId);
    const waiting = scans.filter((scan) => scan.status === "waiting");
    const notAdded = scans.filter((scan) => scan.status === "not_added");
    if (sameScans(waiting, state.waiting) && sameScans(notAdded, state.notAdded)) return;
    set({ waiting, notAdded });
  }

  function flash(count: number) {
    cancelFlash?.();
    set({ sentFlash: count });
    cancelFlash = after(SENT_FLASH_MS, () => {
      cancelFlash = null;
      set({ sentFlash: null });
    });
  }

  async function run(): Promise<DrainResult> {
    if (disposed) return { status: "signed_out", sent: 0, notAdded: 0, remaining: state.waiting.length };
    await refresh();
    if (deps.canSend && !(await deps.canSend())) {
      set({ lastEnd: "offline" });
      return { status: "offline", sent: 0, notAdded: 0, remaining: state.waiting.length };
    }

    const hadWaiting = state.waiting.length > 0;
    const result = await drain({
      store,
      userId,
      send: deps.send,
      isScanActive: () => openScanScreens > 0,
      isOwnerSignedIn: () => !disposed,
      now,
      sleep: interruptibleSleep,
      onProgress: (progress) => set({ progress }),
    });
    if (result.status === "busy") return result;

    sentSinceEmpty += result.sent;
    await refresh();
    set({ progress: null, lastEnd: result.status });

    if (result.status === "empty") {
      if (sentSinceEmpty > 0) flash(sentSinceEmpty);
      sentSinceEmpty = 0;
      if (hadWaiting || result.notAdded > 0) deps.onEmptied?.();
    }
    return result;
  }

  /** A lookup came back empty: say so only when this card does have a scan waiting, which is what a missing warning needs explained. */
  async function logCardMiss(businessId: string, qrId: string, recent?: { now: number; windowMs: number }) {
    try {
      const why = explainCardMiss(await store.list(userId), { businessId, qrId }, recent);
      if (why) console.warn("[offline] a scan is waiting for this card but the lookup did not find it:", why);
    } catch {
      // The log must never turn a lookup into an error.
    }
  }

  function track(promise: Promise<unknown>) {
    const done = promise.then(
      () => undefined,
      () => undefined,
    );
    closing.add(done);
    void done.then(() => closing.delete(done));
  }

  return {
    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    refresh,

    async save(scan) {
      try {
        const { added } = await store.enqueue({ ...scan, userId });
        await refresh();
        return { ok: true, added, waiting: state.waiting.length };
      } catch (error) {
        if (error instanceof OfflineQueueError) {
          if (error.code === "QUEUE_FULL") return { ok: false, reason: "queue_full" };
          if (error.code === "INVALID_SCAN") return { ok: false, reason: "invalid" };
        }
        return { ok: false, reason: "storage" };
      }
    },

    async remove(clientKey) {
      try {
        await store.remove(userId, clientKey);
      } catch (error) {
        console.warn("[offline] could not remove a scan:", error instanceof Error ? error.message : error);
      }
      await refresh();
    },

    async findRecentForCard(businessId, qrId) {
      const found = await store.findRecentForCard(userId, businessId, qrId, now());
      if (!found) await logCardMiss(businessId, qrId, { now: now(), windowMs: DUPLICATE_WINDOW_MS });
      return found;
    },

    async findWaitingForCard(businessId, qrId) {
      const found = await store.findWaitingForCard(userId, businessId, qrId);
      if (!found) await logCardMiss(businessId, qrId);
      return found;
    },

    async clearForSignOut() {
      cancelFlash?.();
      cancelFlash = null;
      sentSinceEmpty = 0;
      await store.clear(userId);
      state = { ...EMPTY_QUEUE_STATE };
      listeners.forEach((listener) => listener());
      deps.onEmptied?.();
    },

    run,

    scanScreenOpened() {
      openScanScreens += 1;
      let closed = false;
      return () => {
        if (closed) return;
        closed = true;
        openScanScreens -= 1;
        if (openScanScreens === 0) track(run());
      };
    },

    async idle() {
      while (closing.size > 0) await Promise.all([...closing]);
    },

    dispose() {
      disposed = true;
      abort();
      cancelFlash?.();
      cancelFlash = null;
      listeners.clear();
    },
  };
}
