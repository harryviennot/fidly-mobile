/**
 * What signing out asks about the scans saved on the phone.
 *
 * Scans still waiting would be deleted with the employee's queue, so that gets
 * its own question, which replaces the generic "are you sure" when a screen has
 * one. The queue is cleared on every sign-out, whatever it shows: an unreadable
 * queue shows nothing, and its encrypted copy and key must not outlive the
 * employee, so the next one on the phone never meets either.
 */
export function signOutSteps(input: {
  waiting: number;
  /** The screen asks "are you sure?" before signing out. */
  confirm: boolean;
}): { ask: "scans" | "generic" | null } {
  if (input.waiting > 0) return { ask: "scans" };
  return { ask: input.confirm ? "generic" : null };
}
