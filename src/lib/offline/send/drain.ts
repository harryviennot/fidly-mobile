/**
 * The send loop: replays the employee's waiting scans, oldest first, one at a
 * time, each with its stored key and scan time.
 *
 * It expires scans past seven days first, then follows `classifySend` for each
 * answer. It looks at `isScanActive()` before every scan and stops (the queue
 * keeps its place) while a scan screen is open, and at `isOwnerSignedIn()` so a
 * scan is never sent with another employee's session. One lock covers the whole
 * process, so a foreground run and a background-task run started together
 * cannot both send: the second returns `busy` at once.
 */

import { classifySend } from "./classify-send";
import { MAX_PAUSES_PER_SCAN, MAX_PAUSE_MS } from "../constants";
import type { QueueStore } from "../queue/queue-store";
import type { QueuedScan } from "../queue/types";

/** Counts for the sending animation. `total = sent + notAdded + remaining`. */
export interface DrainProgress {
  total: number;
  /** Counted by the server, replays included. */
  sent: number;
  /** Scans refused for good during this run (expired ones are not in here). */
  notAdded: number;
  /** Still waiting. */
  remaining: number;
}

export interface DrainDeps {
  store: Pick<QueueStore, "list" | "remove" | "markNotAdded" | "noteRetry" | "expire">;
  userId: string;
  /** Resolves on 2xx (a replay included) and throws the transport's error otherwise. */
  send: (scan: QueuedScan) => Promise<unknown>;
  /** True while a scan screen is open; checked before every scan. */
  isScanActive: () => boolean;
  /** True while the employee who owns this queue is the one signed in; checked before every scan. */
  isOwnerSignedIn: () => boolean | Promise<boolean>;
  /** Epoch milliseconds. */
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  onProgress?: (progress: DrainProgress) => void;
  /** Longest rate-limit wait to sit through; a longer one ends the run. Defaults to five minutes. */
  maxPauseMs?: number;
}

/**
 * - `empty`: nothing is waiting any more.
 * - `scan_active`: stopped for a scan screen; run again when it closes.
 * - `offline`: no connection; run again when it returns.
 * - `retry_later`: something is waiting on a server, session, rate-limit or storage problem.
 * - `signed_out`: the queue's owner is no longer the signed-in employee; nothing more is sent.
 */
export type DrainEnd = "empty" | "scan_active" | "offline" | "retry_later" | "signed_out";

export interface DrainSummary {
  status: DrainEnd;
  sent: number;
  /** Scans that turned into not added in this run, expired ones included. */
  notAdded: number;
  remaining: number;
}

export type DrainResult = { status: "busy" } | DrainSummary;

let running = false;

export async function drain(deps: DrainDeps): Promise<DrainResult> {
  if (running) return { status: "busy" };
  running = true;
  const counts = { sent: 0, notAdded: 0, remaining: 0 };
  try {
    return { status: await sendWaiting(deps, counts), ...counts };
  } catch (error) {
    console.warn("[offline] send run stopped:", error instanceof Error ? error.message : error);
    return { status: "retry_later", ...counts };
  } finally {
    running = false;
  }
}

async function sendWaiting(
  { store, userId, send, isScanActive, isOwnerSignedIn, now, sleep, onProgress, maxPauseMs = MAX_PAUSE_MS }: DrainDeps,
  counts: { sent: number; notAdded: number; remaining: number },
): Promise<DrainEnd> {
  const expired = await store.expire(userId, now());
  counts.notAdded += expired.length;

  // Shops that answered "later": their other scans wait for the next run.
  const skippedBusinesses = new Set<string>();
  let refusedThisRun = 0;
  let started = false;
  let pausedScan: string | null = null;
  let pauses = 0;

  const report = () =>
    onProgress?.({
      total: counts.sent + refusedThisRun + counts.remaining,
      sent: counts.sent,
      notAdded: refusedThisRun,
      remaining: counts.remaining,
    });

  for (;;) {
    const waiting = (await store.list(userId)).filter((scan) => scan.status === "waiting");
    counts.remaining = waiting.length;
    const next = waiting.find((scan) => !skippedBusinesses.has(scan.businessId));
    if (!next) return waiting.length === 0 ? "empty" : "retry_later";
    if (isScanActive()) return "scan_active";
    if (!(await isOwnerSignedIn())) return "signed_out";

    if (!started) {
      started = true;
      report();
    }
    if (pausedScan !== next.clientKey) {
      pausedScan = next.clientKey;
      pauses = 0;
    }

    let verdict;
    try {
      await send(next);
      verdict = classifySend({ ok: true });
    } catch (error) {
      verdict = classifySend({ ok: false, error });
    }

    switch (verdict.kind) {
      case "sent":
        await store.remove(userId, next.clientKey);
        counts.sent += 1;
        counts.remaining -= 1;
        report();
        break;
      case "not_added":
        await store.markNotAdded(userId, next.clientKey, verdict.reason);
        counts.notAdded += 1;
        refusedThisRun += 1;
        counts.remaining -= 1;
        report();
        break;
      case "retry_later":
        await store.noteRetry(userId, next.clientKey, verdict.note);
        skippedBusinesses.add(next.businessId);
        break;
      case "pause":
        pauses += 1;
        if (verdict.ms > maxPauseMs || pauses > MAX_PAUSES_PER_SCAN) return "retry_later";
        await sleep(verdict.ms);
        break;
      case "stop":
        return "offline";
    }
  }
}
