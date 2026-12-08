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

# Round 2 (owner control and fairness)

One review across the three round 2 branches (backend `feat/sta-611-round-2`, scanner
`feat/sta-611-round-2`, web `feat/sta-611-offline-setting`), 2026-12-07: a backend security review
first, then coverage (AC24 to AC33), quality and a security re-check, each in a fresh context.
Backend details are in the backend repo's review.md; this section keeps the cross-repo outcome.

## Security (backend)

- [HIGH, BLOCK] Removed or paused staff could keep crediting for 7 days by backdating. Harry chose
  "owner chooses" (remove dialog, ticked by default); paused scans wait. FIXED (backend 8853b989),
  re-checked closed. Follow-up from the re-check: a removed member's counted scans must also arrive
  within 72 h of the removal (because the box defaults to ticked). STATUS: in the backend fix round.
- [MED] Send-day cap window didn't bind (8x daily cap). FIXED (733e5007: `transactions.received_at`,
  a late scan uses up the day it arrived), re-checked closed.
- [MED] Removing a paused member re-opened the paused period. FIXED (interval on the removal row),
  re-checked closed.
- [MED] Late scans let unassigned staff skip location rules. FIXED (current members follow live rules,
  closed-location fallback), re-checked closed. The plan's AC27 was updated to match.
- [LOW] Current member's late scan dated before joining. STATUS: backend fix round (422).
- [LOW] Release order: 247 then 248 before the backend deploys (the cap window reads `received_at`).
  Recorded in the plan and the PRs.
- [LOW] Settings saves rewrite the whole object (race). STA-622.

## Coverage

VERDICT: one BLOCK, resolved: AC27 tested the opposite of the plan because the audit read the plan
before its update (5b10082); the behaviour is the deliberate security fix. Notes taken: AC26
`employee_id` in the core test, AC29 customer-history route test, a removed member vs the shop
switch, off-with-no-date (backend fix round); the stale-echo settings save bug (web, FIXED
194141d9); plan lines updated (47304ab: AC31 message, AC32 up to 20 shops, weekly limits, AC5).

## Quality

VERDICT: BLOCKERS, all mechanical.
- Scanner: prefetch comment overclaimed "every shop". FIXED 765d1e3 (plus the switch comment and one
  `describe.each` over both switches).
- Web: a test comment said "seven rules"; `src/api` over 30 files. FIXED 194141d9.
- Backend: 6 comments, `transaction.py` 812 lines, 3 folders over 30. STATUS: backend fix round.

## Checks after the fix round

Scanner at 765d1e3: `bun test src plugins` 1323 pass, `tsc` clean, `expo lint` 0 errors (one older
warning), web export builds. Web at 194141d9: type-check, lint and `next build` clean; full test
run in progress.

## QA (2026-12-08, simulator, round 2 backend on dev)

Runbook `docs/qa/offline.md`, QA agent:
- PASS: OFF-01 to 06, 08, 09, 12, 16 to 22.
- FAIL: F03, cold start signed out.
- SKIPPED: OFF-07 (needs a one-hour token expiry), OFF-10, 11 and 15 (real phone, Harry), OFF-13 (unit-tested).
- BLOCKED: OFF-14 (the test browser was busy).

What QA's notes changed:
- Foreground refreshes the owner's switches, and waiting scans retry while the phone looks online but the server is unreachable (421b22b).
- Runbook clarified (408441f).

F03: a stored value read with the wrong key gave garbage (AES-CTR has no integrity check), and
supabase-js signed the employee out. The update path from 2.3.x is proven safe by a test.
- Fixed in f56af76: an HMAC check on v3 values, no key minted over a value, ordered writes.
- Security review of the fix: no BLOCK. MED (a downgrade to v2 stripped the check) and three
  LOWs (subkeys, clearing the queue on every sign-out, item names in logs) fixed in 161ebfb.
- Re-checked on the simulator: a cold start stayed signed in.

Final checks at 161ebfb: `bun test src plugins` 1390 pass, `tsc` clean, `expo lint` 0 errors,
web export builds.
