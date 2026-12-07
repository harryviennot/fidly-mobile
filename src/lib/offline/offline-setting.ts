import type { Business } from "../../types/api";

/**
 * Whether a shop lets its employees scan with no connection. The owner can turn
 * it off; a shop that never set it, or a value that is not a real `false`, is on.
 * Read from the business the phone holds, which an offline start takes from the
 * remembered shop list, so the last known value applies with no connection.
 */
export function offlineAllowed(business: Pick<Business, "settings"> | null | undefined): boolean {
  return business?.settings?.offline_scans_enabled !== false;
}
