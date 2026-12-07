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

/**
 * Why a lookup found nothing although this card has a scan waiting: counts of
 * waiting scans for the same card at another shop and saved before the window,
 * or null when no waiting scan has this card at all (the ordinary miss). For
 * the log only; it carries no ids.
 */
export function explainCardMiss(
  scans: QueuedScan[],
  card: { businessId: string; qrId: string },
  recent?: { now: number; windowMs: number },
): { sameCardOtherShop: number; sameCardOutsideWindow: number } | null {
  const sameCard = scans.filter((scan) => scan.status === "waiting" && scan.qrId === card.qrId);
  if (sameCard.length === 0) return null;
  return {
    sameCardOtherShop: sameCard.filter((scan) => scan.businessId !== card.businessId).length,
    sameCardOutsideWindow: sameCard.filter(
      (scan) =>
        scan.businessId === card.businessId && recent !== undefined && recent.now - Date.parse(scan.scannedAt) > recent.windowMs,
    ).length,
  };
}
