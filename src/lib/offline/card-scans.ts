import type { QueuedScan } from "./types";

/**
 * The most recent scan still waiting to be sent for this card at this shop, or
 * null. Scans the server refused do not count: they will never be credited, so
 * scanning the card again is the right thing to do.
 *
 * With `recent`, only scans saved within `windowMs` of `now` count (the offline
 * screen's double-scan warning); without it, a waiting scan of any age does
 * (the online screen's, so "Save for later" followed by a rescan is not credited twice).
 */
export function waitingScanForCard(
  scans: QueuedScan[],
  card: { businessId: string; qrId: string },
  recent?: { now: number; windowMs: number },
): QueuedScan | null {
  const matches = scans.filter(
    (scan) =>
      scan.status === "waiting" &&
      scan.businessId === card.businessId &&
      scan.qrId === card.qrId &&
      (!recent || recent.now - Date.parse(scan.scannedAt) <= recent.windowMs),
  );
  return matches.at(-1) ?? null;
}
