# STA-611 review (scanner half)

LANE: guarded. One review of `origin/dev...feat/sta-611-offline-scans` (scanner-app) at 495a9d2,
2026-12-07: coverage-auditor (AC9 to AC23), code-quality-reviewer, security-reviewer, fresh
contexts. The backend half is reviewed in the backend repo (`docs/features/STA-611/review.md`).
UX polish ran before the review (b2781a3) and its follow-ups landed in 4a99eea..495a9d2.

## Coverage

VERDICT: BLOCKERS (4).

- [BLOCK] AC9: the offline screen builds the queued scan inside `OfflineScanScreen.handleSave`
  (action from the design, amount or quantity, location, key, time) with no test, and the
  `canSave` gate is untested. STATUS: fix round 1 (3b): extract a pure builder.
- [BLOCK] AC17: redeem buttons on StampFlow / PointsFlow stay live when the connection drops.
  STATUS: fix round 1 (3b).
- [BLOCK] AC11 / AC21 / AC22: the provider's triggers (reconnect, foreground, background →
  reminders, retry timer, task registration, onEmptied) are pinned only by source text.
  STATUS: fix round 1 (3b): extract the event → actions mapping, test it.
- [BLOCK] Offline session with scans waiting, then the network returns: the first send can 401
  and refresh at the same time as the session controller's nudge (and the background task),
  rotating one refresh token twice. STATUS: fix round 1 (3a).
- [NOTE] A background run that empties the queue cancels reminders but leaves the task
  registered. STATUS: fix round 1 (3b).
- [NOTE] A sign-out that skips `useSignOut` (refresh refused) leaves reminders and the task.
  STATUS: fix round 1 (3a).
- [NOTE] "Save for later", then the same card scanned online: no warning on the online screen.
  STATUS: fix round 1 (3b).
- [NOTE] Offline at a shop whose locations were never cached: `requiresLocation` reads false, the
  scan saves without a location and comes back "not added". PR note.
- [NOTE] `scannedAt` is the Save tap, not the card read. Accepted.
- [NOTE] Drift to record in the plan: the full classifier table, send-loop policy constants,
  the cached email, `isMembershipsResolved`. STATUS: plan updated by the coordinator.
- [NOTE] Source-text pins and constant pins in several test files. STATUS: worst ones removed in
  fix round 1 where a behavioural test replaces them.

## Quality

VERDICT: BLOCKERS (3).

- [BLOCK] `stamp/[id].tsx:38,151` comments say the load "never reached the server"; a timeout
  also opens the offline screen. STATUS: fix round 1 (3b).
- [BLOCK] `offline-session.ts:8` "as before" (history). STATUS: fix round 1 (3a).
- [BLOCK] `src/lib/offline/` lands with 37 flat files. STATUS: fix round 1 (3b, last):
  `queue/`, `send/`, `reminders/`, `identity/`.
- [NOTE] History wording in `keychain-key-store.ts` and its test; `queue-store.ts:33` hard-codes
  200; two connectivity rules and NetInfo wrappers; `serialized()` copied in two stores;
  `loadMemberships` / `loadScannableLocations` share a body; the sign-out guard is copied in
  `businesses.tsx` and `lobby.tsx`; `offline` dependency means "offline-capable"; StampFlow and
  PointsFlow grew by ~23 lines each; `blockAfter()` and fixtures copied. Cheap ones in round 1.

## Security

VERDICT: FINDINGS (no HIGH, no BLOCK).

- [MED] Employee A's run can still be sending (asleep on a 429) when employee B signs in; A's
  scans then go out with B's token and are credited to B. STATUS: fix round 1 (3b owner check
  before each send + abort on dispose; 3a clears on a server sign-out).
- [MED, backend] Backdating within 7 days spreads scans over past cap windows. Same finding as
  the backend review; waiting on Harry.
- [LOW] `qrId` reaches the request path unencoded and unvalidated (deep link). STATUS: round 1.
- [LOW] Sign-out clears the queue only when scans wait; not-added rows survive. STATUS: round 1.
- [LOW] The keychain `move_failed` warning logs key names that contain the user id. STATUS: round 1.
- [LOW] The new keychain service uses `AFTER_FIRST_UNLOCK`, not `_THIS_DEVICE_ONLY`; an encrypted
  backup restored on another iPhone carries the session. STATUS: round 1 (switch now, while the
  service is new).
- Checked and sound: replays go through the live route and its server checks, an offline session
  grants nothing server-side, entry needs a real earlier sign-in, `cap_override` never queued,
  redeem never queued, idempotency by key, bounded rate-limit waits, encrypted per-employee
  storage, no customer data in notifications.

## Waivers

None.
