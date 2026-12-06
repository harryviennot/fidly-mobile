/**
 * The queue of scans saved while the phone had no connection.
 *
 * One list per employee, stored under one key in an injected string storage.
 * On the phone that storage is `createEncryptedStore(...)`, so the list is
 * AES-encrypted at rest with a per-key secret. Every operation is serialized
 * per employee: two saves at the same moment both land.
 *
 * Reading never throws: a list that cannot be read or parsed is an empty
 * queue and is reported through `report`. Writing throws an `OfflineQueueError`
 * when the phone could not store the change; `enqueue` also refuses (without
 * writing) when it is full, when the scan is incomplete, or when the existing
 * queue could not be read, so a save never overwrites scans it cannot see.
 */

import { DUPLICATE_WINDOW_MS, MAX_SCAN_AGE_MS, QUEUE_LIMIT } from "./constants";
import { parseQueue, scanProblem, serializeQueue } from "./queue-format";
import type { NewQueuedScan, NotAddedReason, QueuedScan, RetryNote } from "./types";

/** Same shape as `createEncryptedStore(...)` and AsyncStorage. */
export interface StringStorage {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

/** Something wrong with what is on the phone. For logging, never for the screen. */
export type QueueStorageEvent =
  | { kind: "corrupt"; userId: string; /** Entries lost when only some were readable. */ dropped?: number }
  | { kind: "unreadable"; userId: string; error: unknown };

export type OfflineQueueErrorCode =
  /** 200 scans are already waiting. */
  | "QUEUE_FULL"
  /** The scan is missing something it needs to be sent later. */
  | "INVALID_SCAN"
  /** The existing queue could not be read, so nothing was written over it. */
  | "STORAGE_UNREADABLE"
  | "STORAGE_WRITE_FAILED";

export class OfflineQueueError extends Error {
  readonly code: OfflineQueueErrorCode;

  constructor(code: OfflineQueueErrorCode, message: string = code) {
    super(message);
    this.name = "OfflineQueueError";
    this.code = code;
  }
}

export interface QueueStoreDeps {
  storage: StringStorage;
  report?: (event: QueueStorageEvent) => void;
}

export interface QueueStore {
  /** The employee's scans, oldest scan first (waiting and not added). Never throws. */
  list(userId: string): Promise<QueuedScan[]>;
  /** Saves a scan. A key already saved is not saved again (`added: false`). Throws `OfflineQueueError`. */
  enqueue(scan: NewQueuedScan): Promise<{ scan: QueuedScan; added: boolean }>;
  /** Forgets a scan (it was sent, or the employee dismissed a not-added one). Throws only when the write fails. */
  remove(userId: string, clientKey: string): Promise<void>;
  /** A waiting scan that will never be counted. */
  markNotAdded(userId: string, clientKey: string, reason: NotAddedReason): Promise<void>;
  /** A try that left the scan waiting: counts the attempt and records why. */
  noteRetry(userId: string, clientKey: string, note: RetryNote): Promise<void>;
  /** Moves waiting scans older than seven days to not added (`too_old`) and returns them. */
  expire(userId: string, now: number): Promise<QueuedScan[]>;
  /** Deletes everything this employee has saved. */
  clear(userId: string): Promise<void>;
  /** A waiting scan for this card saved in the last ten minutes, or null. */
  findRecentForCard(userId: string, businessId: string, qrId: string, now: number): Promise<QueuedScan | null>;
}

export function queueStorageKey(userId: string): string {
  return `offline-scan-queue.v1.${userId}`;
}

/** Tails of the per-employee operation chains, shared by every store in the process. */
const chains = new Map<string, Promise<unknown>>();

function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).then(task, task);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  chains.set(key, tail);
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });
  return run;
}

const byScanTime = (a: QueuedScan, b: QueuedScan) => Date.parse(a.scannedAt) - Date.parse(b.scannedAt);

export function createQueueStore({ storage, report }: QueueStoreDeps): QueueStore {
  function tell(event: QueueStorageEvent) {
    try {
      report?.(event);
    } catch {
      // A broken reporter must not take the queue down with it.
    }
  }

  async function read(userId: string): Promise<{ scans: QueuedScan[]; unreadable: boolean }> {
    let raw: string | null;
    try {
      raw = await storage.getItem(queueStorageKey(userId));
    } catch (error) {
      tell({ kind: "unreadable", userId, error });
      return { scans: [], unreadable: true };
    }
    if (!raw) return { scans: [], unreadable: false };
    const parsed = parseQueue(raw);
    if (!parsed) {
      tell({ kind: "corrupt", userId });
      return { scans: [], unreadable: false };
    }
    if (parsed.dropped > 0) tell({ kind: "corrupt", userId, dropped: parsed.dropped });
    return { scans: [...parsed.scans].sort(byScanTime), unreadable: false };
  }

  async function write(userId: string, scans: QueuedScan[]): Promise<void> {
    try {
      await storage.setItem(queueStorageKey(userId), serializeQueue(scans));
    } catch (cause) {
      throw new OfflineQueueError("STORAGE_WRITE_FAILED", cause instanceof Error ? cause.message : undefined);
    }
  }

  /** Reads, lets `change` edit the list, and writes only when it returned a new one. */
  function update<T>(
    userId: string,
    change: (scans: QueuedScan[]) => { scans?: QueuedScan[]; result: T },
  ): Promise<T> {
    return serialized(queueStorageKey(userId), async () => {
      const { scans, unreadable } = await read(userId);
      if (unreadable) throw new OfflineQueueError("STORAGE_UNREADABLE");
      const { scans: next, result } = change(scans);
      if (next) await write(userId, next);
      return result;
    });
  }

  /** Runs an update; a queue that could not be read has nothing to change, so it yields `fallback`. */
  async function unlessUnreadable<T>(task: () => Promise<T>, fallback: T): Promise<T> {
    try {
      return await task();
    } catch (error) {
      if (error instanceof OfflineQueueError && error.code === "STORAGE_UNREADABLE") return fallback;
      throw error;
    }
  }

  function changeWaiting(userId: string, clientKey: string, edit: (scan: QueuedScan) => QueuedScan) {
    return unlessUnreadable(
      () =>
        update(userId, (scans) => {
          const index = scans.findIndex((s) => s.clientKey === clientKey && s.status === "waiting");
          if (index < 0) return { result: undefined };
          const next = [...scans];
          next[index] = edit(scans[index]);
          return { scans: next, result: undefined };
        }),
      undefined,
    );
  }

  const list = (userId: string) =>
    serialized(queueStorageKey(userId), async () => (await read(userId)).scans);

  return {
    list,

    async enqueue(input) {
      const problem = scanProblem(input);
      if (problem) throw new OfflineQueueError("INVALID_SCAN", problem);
      return update<{ scan: QueuedScan; added: boolean }>(input.userId, (scans) => {
        const existing = scans.find((s) => s.clientKey === input.clientKey);
        if (existing) return { result: { scan: existing, added: false } };
        if (scans.filter((s) => s.status === "waiting").length >= QUEUE_LIMIT) {
          throw new OfflineQueueError("QUEUE_FULL");
        }
        const scan: QueuedScan = { ...input, status: "waiting", attempts: 0 };
        return { scans: [...scans, scan], result: { scan, added: true } };
      });
    },

    remove: (userId, clientKey) =>
      unlessUnreadable(
        () =>
          update(userId, (scans) => {
            const next = scans.filter((s) => s.clientKey !== clientKey);
            return next.length === scans.length ? { result: undefined } : { scans: next, result: undefined };
          }),
        undefined,
      ),

    markNotAdded: (userId, clientKey, reason) =>
      changeWaiting(userId, clientKey, ({ note: _note, ...scan }) => ({ ...scan, status: "not_added", reason })),

    noteRetry: (userId, clientKey, note) =>
      changeWaiting(userId, clientKey, (scan) => ({ ...scan, note, attempts: scan.attempts + 1 })),

    expire: (userId, now) =>
      unlessUnreadable(
        () =>
          update<QueuedScan[]>(userId, (scans) => {
            const expired: QueuedScan[] = [];
            const next = scans.map((scan) => {
              if (scan.status !== "waiting" || now - Date.parse(scan.scannedAt) <= MAX_SCAN_AGE_MS) return scan;
              const { note: _note, ...rest } = scan;
              const moved: QueuedScan = { ...rest, status: "not_added", reason: "too_old" };
              expired.push(moved);
              return moved;
            });
            return expired.length > 0 ? { scans: next, result: expired } : { result: expired };
          }),
        [],
      ),

    clear: (userId) => serialized(queueStorageKey(userId), () => storage.removeItem(queueStorageKey(userId))),

    async findRecentForCard(userId, businessId, qrId, now) {
      const scans = await list(userId);
      const recent = scans.filter(
        (s) =>
          s.status === "waiting" &&
          s.businessId === businessId &&
          s.qrId === qrId &&
          now - Date.parse(s.scannedAt) <= DUPLICATE_WINDOW_MS,
      );
      return recent.at(-1) ?? null;
    },
  };
}
