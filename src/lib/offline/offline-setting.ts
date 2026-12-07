import type { Business, Membership } from "../../types/api";

/**
 * Whether this employee may scan with no connection at this shop: the shop's
 * switch and the employee's own switch, both set by the owner, must be on. A
 * missing switch, or a value that is not a real `false`, is on. Both are read
 * from what the phone holds, which an offline start takes from the remembered
 * shop list, so the last known values apply with no connection.
 */
export function offlineAllowed(
  business: Pick<Business, "settings"> | null | undefined,
  membership?: Pick<Membership, "offline_scans_enabled"> | null,
): boolean {
  return business?.settings?.offline_scans_enabled !== false && membership?.offline_scans_enabled !== false;
}
