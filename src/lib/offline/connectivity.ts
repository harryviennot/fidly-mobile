/** The parts of NetInfo's state that decide whether the phone counts as online. */
export interface ConnectivityState {
  isConnected: boolean | null;
  isInternetReachable?: boolean | null;
}

/**
 * Whether to treat the phone as online.
 *
 * Only a definite "no" counts as offline. While NetInfo is still working it out
 * (`null`), and on a captive portal that reports a connection, the phone is
 * treated as online and the request's own failure decides what happens next.
 */
export function isOnline(state: ConnectivityState): boolean {
  if (state.isConnected === false) return false;
  if (state.isInternetReachable === false) return false;
  return true;
}
