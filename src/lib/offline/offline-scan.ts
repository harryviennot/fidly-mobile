import type { NewQueuedScan } from "./types";

/** The program type the phone remembers for the shop; null when it has never seen it. */
export type OfflineProgram = "stamp" | "points" | null;

/**
 * Whether "Save scan" is allowed: the phone knows the shop's program type, a
 * points scan has an amount, and a shop that needs a location has one selected
 * (the same rule the server applies when the scan is sent).
 */
export function offlineSaveGate(input: {
  program: OfflineProgram;
  /** What was typed on the keypad; ignored for a stamp shop. */
  amount: number;
  requiresLocation: boolean;
  hasLocation: boolean;
}): { canSave: boolean; missingLocation: boolean } {
  const missingLocation = input.requiresLocation && !input.hasLocation;
  const hasWhatItNeeds = input.program === "points" ? input.amount > 0 : input.program === "stamp";
  return { canSave: hasWhatItNeeds && !missingLocation, missingLocation };
}

/**
 * The scan the offline screen saves, without its employee (the queue adds
 * that). A points shop saves the amount and never a quantity; a stamp shop the
 * reverse. The time is when the employee pressed Save.
 */
export function buildOfflineScan(input: {
  program: "stamp" | "points";
  businessId: string;
  /** The scanned QR value: the customer's enrollment id. */
  qrId: string;
  quantity: number;
  amount: number;
  locationId?: string | null;
  clientKey: string;
  /** Epoch milliseconds. */
  now: number;
}): Omit<NewQueuedScan, "userId"> {
  return {
    clientKey: input.clientKey,
    businessId: input.businessId,
    qrId: input.qrId,
    action: input.program,
    ...(input.program === "points" ? { amount: input.amount } : { quantity: input.quantity }),
    ...(input.locationId ? { locationId: input.locationId } : {}),
    scannedAt: new Date(input.now).toISOString(),
  };
}

/**
 * One key per screen: the first call mints it and every later call returns the
 * same one, so pressing Save twice is one scan (the queue keeps a key once).
 */
export function createScreenKey(mint: () => string): () => string {
  let key: string | null = null;
  return () => (key ??= mint());
}
