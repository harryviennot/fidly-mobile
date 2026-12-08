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

/** How long the shop list stays as it is before coming back to the app asks for it again. */
export const MEMBERSHIPS_REFRESH_MS = 5 * 60_000;

/**
 * Whether coming back to the foreground should reload the shop list, so the
 * owner's switches reach a phone that stayed open. Only while online, only when
 * the last answer from the server is at least five minutes old, and not within
 * five minutes of the last try, so a server that is down is not asked at every
 * foreground. A time ahead of the clock (the clock was set back) is no proof of
 * freshness.
 */
export function shouldRefreshMemberships(input: {
  now: number;
  /** When the shop list last came from the server, or null if it never has. */
  lastLoadedAt: number | null;
  /** When the shop list was last asked for, answered or not, or null if never. */
  lastAttemptAt: number | null;
  online: boolean;
}): boolean {
  if (!input.online) return false;
  const old = (at: number | null) => at === null || input.now - at >= MEMBERSHIPS_REFRESH_MS || at > input.now;
  return old(input.lastLoadedAt) && old(input.lastAttemptAt);
}
