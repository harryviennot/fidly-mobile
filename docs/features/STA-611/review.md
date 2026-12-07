# STA-611 review (scanner half)

LANE: guarded. One review of `origin/dev...feat/sta-611-offline-scans` (scanner-app) at 495a9d2,
2026-12-07: coverage-auditor (AC9 to AC23), code-quality-reviewer, security-reviewer, fresh
contexts. The backend half is reviewed in the backend repo (`docs/features/STA-611/review.md`).
UX polish ran before the review (b2781a3) and its follow-ups landed in 4a99eea..495a9d2.

## Coverage

VERDICT: BLOCKERS (4).

- [BLOCK] AC9: the offline screen builds the queued scan inside `OfflineScanScreen.handleSave`
  (action from the design, amount or quantity, location, key, time) with no test, and the
  `canSave` gate is untested. STATUS: FIXED (`queue/offline-scan.ts`, 045197a/42bcdab), re-checked.
- [BLOCK] AC17: redeem buttons on StampFlow / PointsFlow stay live when the connection drops.
  STATUS: FIXED (`rewardsGate`, `useScanGuards`), re-checked.
- [BLOCK] AC11 / AC21 / AC22: the provider's triggers (reconnect, foreground, background →
  reminders, retry timer, task registration, onEmptied) are pinned only by source text.
  STATUS: FIXED (`queue/triggers.ts` + tests), re-checked.
- [BLOCK] Offline session with scans waiting, then the network returns: the first send can 401
  and refresh at the same time as the session controller's nudge (and the background task),
  rotating one refresh token twice. STATUS: FIXED (`session-refresh.ts`, single flight;
  `reconnect-refresh.test.ts` fails with the old calls), re-checked.
- [NOTE] A background run that empties the queue cancels reminders but leaves the task
  registered. STATUS: FIXED.
- [NOTE] A sign-out that skips `useSignOut` (refresh refused) leaves reminders and the task.
  STATUS: FIXED (`onSignedOut`).
- [NOTE] "Save for later", then the same card scanned online: no warning on the online screen.
  STATUS: FIXED (waiting-scan warning on both screens).
- [NOTE] Offline at a shop whose locations were never cached: `requiresLocation` reads false, the
  scan saves without a location and comes back "not added". PR note.
- [NOTE] `scannedAt` is the Save tap, not the card read. Accepted.
- [NOTE] Drift to record in the plan: the full classifier table, send-loop policy constants,
  the cached email, `isMembershipsResolved`. STATUS: plan updated by the coordinator.
- [NOTE] Source-text pins and constant pins in several test files. STATUS: removed where a behavioural
  test replaced them; import-boundary and no-redeem guards kept.

## Quality

VERDICT: BLOCKERS (3).

- [BLOCK] `stamp/[id].tsx:38,151` comments say the load "never reached the server"; a timeout
  also opens the offline screen. STATUS: FIXED, re-checked.
- [BLOCK] `offline-session.ts:8` "as before" (history). STATUS: FIXED, re-checked.
- [BLOCK] `src/lib/offline/` lands with 37 flat files. STATUS: FIXED (7ab4283): root 9 files,
  `queue/` 17, `send/` 10, `reminders/` 5, `identity/` 6; `utils/money/`. Re-checked.
- [NOTE] History wording in `keychain-key-store.ts` and its test; `queue-store.ts:33` hard-codes
  200; two connectivity rules and NetInfo wrappers; `serialized()` copied in two stores;
  `loadMemberships` / `loadScannableLocations` share a body; the sign-out guard is copied in
  `businesses.tsx` and `lobby.tsx`; `offline` dependency means "offline-capable"; StampFlow and
  PointsFlow grew by ~23 lines each; `blockAfter()` and fixtures copied. Fixed except the two connectivity
  wrappers (PR note) and StampFlow/PointsFlow size (pre-existing).

## Security

VERDICT: FINDINGS (no HIGH, no BLOCK).

- [MED] Employee A's run can still be sending (asleep on a 429) when employee B signs in; A's
  scans then go out with B's token and are credited to B. STATUS: FIXED (owner check before every
  send, `signed_out` end, abort on dispose; test A asleep → B signs in → nothing sent as B).
- [MED, backend] Backdating within 7 days spreads scans over past cap windows. Same finding as
  the backend review; waiting on Harry.
- [LOW] `qrId` reaches the request path unencoded and unvalidated (deep link). STATUS: FIXED (UUID on save and read,
  encoded). The online `getCustomer` path has the same pre-existing pattern: PR note.
- [LOW] Sign-out clears the queue only when scans wait; not-added rows survive. STATUS: FIXED.
- [LOW] The keychain `move_failed` warning logs key names that contain the user id. STATUS: FIXED (key kind only).
- [LOW] The new keychain service uses `AFTER_FIRST_UNLOCK`, not `_THIS_DEVICE_ONLY`; an encrypted
  backup restored on another iPhone carries the session. STATUS: FIXED (`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`).
- Checked and sound: replays go through the live route and its server checks, an offline session
  grants nothing server-side, entry needs a real earlier sign-in, `cap_override` never queued,
  redeem never queued, idempotency by key, bounded rate-limit waits, encrypted per-employee
  storage, no customer data in notifications.

Re-check after fix round 1: all BLOCKs verified at 7ab4283; full suite 1242 pass, tsc clean,
lint clean (one older warning), web export builds.

## Waivers

None.
