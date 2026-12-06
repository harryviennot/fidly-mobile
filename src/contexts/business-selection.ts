type UserId = string | null | undefined;

/**
 * Follows the signed-in user across renders and says when the stored shop
 * choice belongs to someone who just left: a signed-in employee became nobody,
 * or someone else. An empty user before that only means auth is still restoring
 * the session, and the choice must survive it.
 */
export function createSelectionOwner(initialUserId: UserId) {
  let previousUserId = initialUserId;
  return {
    /** Records the user for this render; true when the stored shop should go. */
    userIs(userId: UserId): boolean {
      const left = !!previousUserId && previousUserId !== userId;
      previousUserId = userId;
      return left;
    },
  };
}

/**
 * Whether the shop list has been answered for the signed-in employee, so that
 * an empty list can be read as "on no team".
 *
 * It has not been answered while the list is being asked for again after a
 * failure: the error is cleared and the list is still empty, which would
 * otherwise read as an empty team and send the employee to the team-code screen.
 */
export function isMembershipsResolved(input: {
  userId: UserId;
  /** The employee whose answer the state currently holds. */
  resolvedFor: string | null;
  loading: boolean;
  membershipCount: number;
}): boolean {
  if (!input.userId || input.resolvedFor !== input.userId) return false;
  return !(input.loading && input.membershipCount === 0);
}
