/**
 * What signing out does about the scans saved on the phone.
 *
 * Scans still waiting would be deleted with the employee's queue, so that gets
 * its own question, which replaces the generic "are you sure" when a screen has
 * one. Whatever the queue holds (waiting or refused) is deleted on sign-out, so
 * the next employee on the phone never meets it.
 */
export function signOutSteps(input: {
  waiting: number;
  notAdded: number;
  /** The screen asks "are you sure?" before signing out. */
  confirm: boolean;
}): { ask: "scans" | "generic" | null; clearQueue: boolean } {
  if (input.waiting > 0) return { ask: "scans", clearQueue: true };
  return { ask: input.confirm ? "generic" : null, clearQueue: input.notAdded > 0 };
}
