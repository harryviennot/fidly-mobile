import type { NewQueuedScan, QueuedScan } from "./types";

/** Bump when the stored shape changes; a reader that sees another version reads an empty queue. */
export const QUEUE_FORMAT_VERSION = 1;

/** A card id as the QR on a wallet card carries it: a UUID. */
const CARD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isCardId = (value: unknown): value is string => typeof value === "string" && CARD_ID.test(value);

const ACTIONS = new Set(["stamp", "points"]);
const STATUSES = new Set(["waiting", "not_added"]);

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** True when `value` is an ISO date the phone can compare against the clock. */
function isParseableTime(value: unknown): value is string {
  return isText(value) && !Number.isNaN(Date.parse(value));
}

/** Why a scan cannot be saved, or null when it can. */
export function scanProblem(scan: NewQueuedScan): string | null {
  if (!isText(scan.clientKey) || !isText(scan.userId) || !isText(scan.businessId) || !isText(scan.qrId)) {
    return "a scan needs a key, an employee, a business and a card";
  }
  if (!isCardId(scan.qrId)) return "the card id is not a card id";
  if (!isParseableTime(scan.scannedAt)) return "scannedAt is not a date";
  if (scan.action === "points") {
    if (typeof scan.amount !== "number" || !Number.isFinite(scan.amount) || scan.amount <= 0) {
      return "a points scan needs a positive amount";
    }
  } else if (scan.action !== "stamp") {
    return "unknown action";
  }
  if (scan.quantity != null && (!Number.isInteger(scan.quantity) || scan.quantity < 1)) {
    return "quantity must be a whole number of at least 1";
  }
  return null;
}

/** One stored entry, or null when it is not a scan this build can send. */
function readEntry(entry: unknown): QueuedScan | null {
  if (!entry || typeof entry !== "object") return null;
  const e = entry as Record<string, unknown>;
  if (!isText(e.clientKey) || !isText(e.userId) || !isText(e.businessId) || !isText(e.qrId)) return null;
  if (!isCardId(e.qrId)) return null;
  if (!isParseableTime(e.scannedAt)) return null;
  if (typeof e.action !== "string" || !ACTIONS.has(e.action)) return null;
  if (typeof e.status !== "string" || !STATUSES.has(e.status)) return null;
  const scan: QueuedScan = {
    clientKey: e.clientKey,
    userId: e.userId,
    businessId: e.businessId,
    qrId: e.qrId,
    action: e.action as QueuedScan["action"],
    scannedAt: e.scannedAt,
    status: e.status as QueuedScan["status"],
    attempts: typeof e.attempts === "number" && e.attempts >= 0 ? e.attempts : 0,
  };
  if (typeof e.quantity === "number") scan.quantity = e.quantity;
  if (typeof e.amount === "number") scan.amount = e.amount;
  if (isText(e.locationId)) scan.locationId = e.locationId;
  if (isText(e.reason)) scan.reason = e.reason as QueuedScan["reason"];
  if (isText(e.note)) scan.note = e.note as QueuedScan["note"];
  return scan;
}

export interface ParsedQueue {
  scans: QueuedScan[];
  /** Entries that could not be read and were left out. */
  dropped: number;
}

/** The stored text as scans, or null when it is not a queue this build understands. */
export function parseQueue(raw: string): ParsedQueue | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const file = value as { v?: unknown; scans?: unknown };
  if (file.v !== QUEUE_FORMAT_VERSION || !Array.isArray(file.scans)) return null;
  const scans: QueuedScan[] = [];
  for (const entry of file.scans) {
    const scan = readEntry(entry);
    if (scan) scans.push(scan);
  }
  return { scans, dropped: file.scans.length - scans.length };
}

export function serializeQueue(scans: QueuedScan[]): string {
  return JSON.stringify({ v: QUEUE_FORMAT_VERSION, scans });
}
