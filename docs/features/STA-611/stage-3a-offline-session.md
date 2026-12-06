# STA-611 stage 3a: offline session (cold start offline, caches, keychain class)

Worktree: `/Users/harryviennot/LocalDocuments/fidelity/scanner-app/.claude/worktrees/sta-611-session`,
branch `feat/sta-611-offline-session`, cut from the stage 2 tip of `feat/sta-611-offline-scans`.
Commit there, never push, no PR; the coordinator merges it back. Run `npm ci` (or the repo's
install command) first: this worktree has no `node_modules`.
Read first: `plan.md`, `context.md`, then `docs/features/STA-497/` (all of it: the auth listener
deadlock, sign-out scope, the two-step token write) and `docs/qa/session.md` (SES-05).
This stage owns AC15, AC23 and the auth side of AC16. Stage 3b runs in parallel in another
worktree and owns every screen, the queue provider, notifications and the background task:
do not touch `src/app/(protected)/stamp/`, `src/components/confirmation/`, `src/hooks/use-sign-out.ts`,
locale files, or anything under `src/components/offline/`.

## Work

1. Cache on every successful online load, per employee: the identity (user id, email), the
   memberships list as the business picker gets it, the scannable locations and
   `requires_location` per business, and the last-online time. Use the stage 2 serializer in
   `src/lib/offline/` and the existing encrypted store; never cache customer data.
2. Cold start: when the network is down (`NetInfo.fetch()` at boot, or the session restore
   fails with a network error) and the stage 2 launch decision says `offline_session`, the app
   shows the lobby of the last selected shop from the cache, then the camera, without waiting
   for supabase-js's ~30 s refresh retries. The cached user must look like the online user to
   the rest of the app (same `user.id`), plus an `isOfflineSession` flag on the auth context.
3. When the network returns, supabase-js refreshes as usual. On success the app leaves the
   offline session silently and reloads memberships. On a definitive refusal (revoked refresh
   token, `invalid_grant`), the app signs out as it does today. The stored session must never be
   deleted because a refresh failed for network reasons (STA-497 failure report 06 is the
   opposite trap: read it).
4. No awaits inside the auth listener, ever (STA-497). If the boot path needs async work, do it
   outside the listener, as `auth-listener.ts` does.
5. Business and location contexts: on a network failure, fall back to the cache instead of
   `error = "NETWORK_UNREACHABLE"` and an empty list. The raw code string must never reach the
   screen again (today `businesses.tsx` prints it).
6. Keychain class: the session encryption key item in `large-secure-store.ts` moves to
   `keychainAccessible: AFTER_FIRST_UNLOCK`, so a background task on a locked iPhone can read it.
   Existing installs: read the key with the old class, rewrite it with the new one, keep the
   ciphertext as is. A failed rewrite keeps the old item and retries next launch; it never
   signs the employee out. Android ignores the option.
7. Sign-out clears that employee's identity cache (the queue itself is 3b's).
8. Web build: unchanged behaviour (no offline session on web).

## Tests first

Pure tests where the logic allows it, with `src/lib/auth/fake-supabase.ts` for the client:
- cold start offline with an expired access token and a 2-day-old cache → offline session at once;
- the same with an 8-day-old cache → welcome;
- offline session, then the network returns and the refresh succeeds → normal session, same user;
- refresh refused with `invalid_grant` → signed out; network error → still in the offline session;
- the key rewrite: old-class key present → rewritten, same session readable; a rewrite that throws
  → still signed in, retried next launch;
- memberships load fails offline → cached list, no raw error code.
Pin wiring the tests can't reach with a source-reading invariant test, as
`scan-flow-invariants.test.ts` does.

## Verify (this stage only)

Your new tests plus `src/lib/auth` and `src/contexts` tests, then `npx tsc --noEmit`. Update
SES-05 in `docs/qa/session.md` to "expected to pass" with the new steps. Commit only your paths,
no co-author trailer. Report: summary, how boot decides "offline" (exact signals), deviations,
test counts, `git diff --stat feat/sta-611-offline-scans`.
