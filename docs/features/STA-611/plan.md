# Plan: Offline scans

ISSUE: STA-611 (https://linear.app/stampeo/issue/STA-611)
LANE: guarded (delayed crediting of customer balances, crediting RPC migration, scanner sign-in)
BRANCH: feat/sta-611-offline-scans (backend + scanner-app)
REPOS: backend, scanner-app
MIGRATION: yes, 247_add_progress_occurred_at.sql (246 went to STA-266)
STATUS: APPROVED (2026-12-06, Harry), with his three additions: sending animation, reminder
notifications, background sending

## Problem

When a shop loses its connection, the scanner stops: every scan ends on "Failed to load customer",
and an app opened with no network never reaches the camera (SES-05). The pricing page lists
"Offline scanning" as coming soon on every plan. `POST /sync` exists but nothing calls it, and it
can't be wired as is: it has its own id namespace (a scan that timed out and is then queued could
count twice), it looks customers up by the wrong id, sends no wallet update and records the sync
time instead of the scan time.

## Decisions

- Replay through the live scan route, not `/sync`: the queued scan is the same `POST /stamps`
  request with the same `client_key`, so the existing per-business dedupe makes double counting
  impossible, and wallet push, events, locations and points all come for free.
- Delete the `/sync` route and `queued_scans.py` (no caller; closes STA-349 and STA-345). The
  empty `offline_queue` table is dropped by a follow-up issue after a read of prod and dev.
- Scans keep their real time: optional `scanned_at` on the request, written to
  `transactions.created_at`. Accepted for scanner scans only, at most 7 days old, up to 5 minutes
  ahead of the server (then clamped to now).
- Rules that depend on time use the scan's time: the earning-cap window containing it, the
  promotional events running at that moment. Everything else (reward ladder, levels, reward
  expiry) is evaluated when the scan is sent.
- Offline actions: stamps (with the quantity stepper) and points (amount keypad). Rewards are
  never redeemed offline: the phone can't know what the customer holds.
- The phone shows no name or balance offline (it has none). It knows the program type from the
  cached card design.
- Offline sign-in: an employee who was signed in on this phone in the last 7 days can open the
  app offline and scan. Their identity (user id, email), memberships, scannable locations and
  design are cached, encrypted, on every online load. Never customer data.
- The queue lives on the phone, encrypted with the existing session store, per employee,
  200 scans at most, kept 7 days.
- Sending is automatic: on reconnect, on app open and foreground, and every 2 min while a run
  ended "retry later", oldest first, one at a time, paused while a scan screen is open, only
  with a live session owned by the queue's employee. A shop that answers "later" is skipped
  for the rest of that run. 429 waits for `Retry-After` (1 s to 5 min; 20 s in the background),
  at most 5 times per scan, then the run ends as "retry later".
- Background sending (`expo-background-task`), best effort on top of the above: Android runs it
  about every 15 min when online; iOS runs it when iOS decides (often overnight on a charger)
  and never after the app is swiped away. Registered only while scans wait. One send loop, one
  lock: foreground and background never send at the same time.
- The session encryption key moves to the "after first unlock" keychain class, so a background
  run on a locked iPhone can read it (Apple's class for background work). Existing installs are
  rewritten on next open without signing anyone out.
- Reminders are local notifications (`expo-notifications`, no server, no push token): offered on
  the saved screen the first time a scan is saved offline (the system question is asked only when
  the employee taps "Turn on reminders", and the offer returns on the next offline save until it
  has been answered once); when the app leaves the screen with scans waiting, one
  reminder after 1 hour, then one a day; the last one, the day before they expire, says they
  will be lost. Any send that empties the queue cancels them.
- No plan gating (every plan, as advertised). Native apps only; the web scanner is unchanged.

## UX decisions

- PLACEMENT: a status strip under the business banner on the camera screen and on the lobby,
  plus a new offline scan screen inside the existing `stamp/[id]` route. No new route or tab.
- ENTRY: automatic. The strip appears when the phone is offline or scans are waiting.
- ADDED: offline scan screen with one primary block "Save scan" - removes the dead end.
- ADDED: strip states: offline / N waiting / sending N / N not added (warning) / N sent (brief).
  Answers "did my scans go through?".
- ADDED: tapping the strip opens a `BottomSheet` listing waiting and not-added scans (time, +N
  stamps or amount, reason). A not-added row can be removed. Answers "which one failed and why".
- ADDED: line on the offline screen "Rewards need a connection" - prevents promising a reward.
- ADDED: warning on the offline screen when the same card has a scan waiting from the last
  10 minutes - prevents an accidental double scan.
- ADDED: sign-out with waiting scans asks first (they would be deleted) - prevents silent loss.
- ADDED: a timed-out scan whose check also failed offers "Save for later" (same key, safe).
- ADDED (Harry): sending animation in the strip: the waiting count ticks down over a progress
  fill, then a check and "N sent" for 2 s before the strip folds away. Ease-out, no bounce, a
  light success haptic at the end. Answers "is it doing anything?".
- ADDED (Harry): reminder notifications (Decisions) - prevents scans dying on a closed app.
  Tapping one opens the lobby, which starts sending.
- REJECTED: caching customer names and balances on the phone (personal data at rest on staff
  phones, stale the moment another phone scans); a dashboard "sent later" marker (metadata is
  recorded so it can come later); manager cap override offline; reminders sent from the server.
- MOBILE: phone only. Strip = one 44pt row, theme colours; the screen keeps the stepper or
  keypad in the lower half and the save block at the bottom.
- REUSES: `StampStepper`, `Keypad`, `BottomSheet`, `BlockButton`, `PressableScale`,
  `AlertProvider`. NEW: `OfflineScanScreen`, `OfflineStatusStrip`, `PendingScansSheet` in
  `src/components/offline/` (nothing in the kit shows a queue).

## Non-goals

Redeem, void or adjust offline. Web scanner offline. Guaranteed background sending on iOS (iOS
decides). Dashboard changes.
Marketing, email and help-page copy (follow-up once the store build is live). Dropping
`offline_queue`. Offline join codes or sign-up QR.

## Edge cases considered

- Request timed out and may have landed, then saved for later: the replay answers "already
  counted" and leaves the queue as sent.
- QR from another shop scanned offline: not added at send time, "not a card from this shop".
- Program switched from stamps to points (or back) before sending: not added, reason shown.
- Earning cap full at send time, in the scan's window: not added, "limit reached"; partial fit
  is clamped by the server as today.
- Member paused, billing paused, membership removed, 5xx, 401 with failed refresh: the scan
  stays waiting with a note and is retried; it becomes "too old" after 7 days.
- Device clock set back: the server refuses scans older than 7 days; within 7 days it can move a
  scan to an earlier cap window. Considered and accepted: online scanning is no stricter.
- Several waiting scans for one customer: sent in scan order. An online scan made before they go
  out lands first; counts commute, accepted.
- No design cached yet (first use ever offline): the offline screen can't pick stamps or points
  and says a connection is needed once.
- Another employee signs in on the same phone: they never see or send the first one's scans.
- Rate limit (60/min per IP) during a long send: wait for `Retry-After`, then continue.
- Reward and level-gift expiry start at send time (at most 7 days later). Accepted.
- Migration and app deploy in either order: the new code passes `p_occurred_at` only for a
  scan carrying `scanned_at`, so live scans work against the old function too.

## Acceptance criteria

Backend
- AC1: Given a scanner scan with `scanned_at` 3 hours ago, when it credits, then the transaction's
  `created_at` is that time, `metadata.offline` is true, and `last_activity_at` never moves back.
- AC2: Given `scanned_at` older than 7 days, then 422 `SCAN_TOO_OLD` and nothing is written; more
  than 5 min ahead, 422 `SCANNED_AT_INVALID`; up to 5 min ahead, it is recorded at server now.
- AC3: Given `scanned_at` from a dashboard (non-scanner) caller, then 422 and nothing is written.
- AC4: Given a stamp already recorded with key K, when the same request comes back with K and a
  `scanned_at`, then it answers `replayed:true`, nothing more is written and no push is sent.
- AC5: Given a weekly cap full for the week of `scanned_at` but empty this week, then
  `EARNING_CAP_REACHED`. (The reverse case no longer credits: round 2, AC28.)
- AC6: Given a double-stamp event that ended after `scanned_at` but before sending, then the scan
  gets the event; an event that started after `scanned_at` does not apply.
- AC7: Given a scan without `scanned_at`, then behaviour is unchanged (atomic and legacy paths).
- AC8: `POST /sync/{business_id}` no longer exists (404).

Scanner
- AC9: Given the phone is offline (or the customer load fails unreachable or timed out), when a
  card is scanned, then the offline screen opens for the cached program type, and saving adds one
  waiting scan with a new key, the QR id, quantity or amount, location and scan time.
- AC10: Given a stamp or points request fails unreachable, then it is saved with the SAME key; a
  timeout whose check returns unknown offers "Save for later" with the same key.
- AC11: Given waiting scans and the connection returns, then they are sent oldest first, one at a
  time, with their keys and `scanned_at`; 2xx (including replayed) removes them; 404, 409,
  `SCAN_TOO_OLD`, `SCANNED_AT_INVALID`, `AMOUNT_REQUIRED`, `PROGRAM_TYPE_CHANGED`,
  `EARNING_CAP_REACHED`, `LOCATION_*` (403 included) and any other 4xx mark them not added with
  a reason; 5xx, timeout, 401, 402 and the other 403s (paused member, billing, removed) keep them
  waiting; a network failure ends the run; 429 pauses until `Retry-After`. A phone clock more
  than 5 min fast makes scans "not added" (`SCANNED_AT_INVALID`); accepted.
- AC12: Given a scan screen is open, then sending pauses and resumes when it closes.
- AC13: Given 200 waiting scans, then saving is refused with a reason; scans older than 7 days
  become not added (too old) and are never sent.
- AC14: Given the same card has a waiting scan from the last 10 minutes, then the offline screen
  shows the warning; saving is still allowed.
- AC15: Given a signed-in employee who last loaded online less than 7 days ago, when the app
  cold-starts offline (access token valid or expired), then they reach the lobby and the camera
  of their last shop without waiting on the 30s refresh; older than 7 days, the welcome screen.
- AC16: Given employee A has waiting scans and signs out, then they are warned; confirming
  deletes them; employee B signing in on that phone never sees or sends them.
- AC17: The offline screen never offers a reward, and redeem buttons are never shown offline.
- AC18: Every new string exists in en, fr, es and pl (catalog parity test).
- AC19: Given scans are sending, then the strip shows the remaining count and progress, and when
  the queue empties, "N sent" with a check for 2 s, then it hides; motion is ease-out only.
- AC20: Given the first offline save, the saved screen offers reminders; the system question is
  asked only when the employee taps it; if refused, no reminder is ever scheduled.
- AC21: Given scans waiting when the app goes to the background, then reminders are scheduled at
  +1 h and then daily, the last one the day before expiry with the "will be lost" text; a send
  that empties the queue (foreground or background) cancels all of them; an empty queue never
  schedules one; re-backgrounding replaces them, never stacks them.
- AC22: Given scans waiting and the app in the background, when the background task runs, then
  it sends with the AC11 rules through the same loop; it never runs while the foreground loop
  is sending; it is registered while scans wait and unregistered when the queue is empty.
- AC23: Given an install whose session key uses the default keychain class, when the new version
  opens, then the key is rewritten "after first unlock" and the employee stays signed in.

## File layout

Backend: `app/services/programs/occurred_at.py` (bounds + validation, pure), a parameter threaded
through `stamps.py` → `add_progress` → RPC, `earning_caps`, events. No logic added to
`service.py` (2129 lines) beyond the parameter. Delete `sync.py`, `queued_scans.py` and their tests.
Scanner: `src/lib/offline/` (queue, send loop, response classifier, identity and membership cache,
all pure TS with injected storage, clock and sender), `src/components/offline/` (3 components),
`src/hooks/useOfflineQueue.ts`, `src/lib/offline/background-task.ts` (top-level `defineTask`).
New native deps: `@react-native-community/netinfo`, `expo-notifications`, `expo-background-task`,
`expo-task-manager` (all via `npx expo install`, SDK 54 versions).
Stages: 1 backend ‖ 2 scanner core (pure: queue, send loop + lock, classifier, reminder schedule)
→ 3a offline session + keychain + background task ‖ 3b scan UI + strip + notifications.

## Touched areas and risks

STA-497 auth listener traps (no awaits, sign-out scope) and the keychain-class rewrite of the
session key (a wrong move signs every employee out); token refresh from the background task
(same supabase client, single flight); background tasks don't run on the iOS simulator
(device check); the atomic RPC signature (drop and
recreate in one migration, PostgREST ambiguity otherwise); `client_key` replay matching;
earning caps; events; Activity times (live reads of `transactions`, no rollups since mig 217);
release order: backend to prod first, then scanner 2.4.0 through the stores.

## Round 2 (owner control and fairness)

STATUS: APPROVED (2026-12-07, Harry: "ok for all your recommendations and decisions"; then the
removed-staff choice and the per-employee switch). RELEASE ORDER: migrations 247 then 248 before
the backend deploys (the cap window reads `received_at`, and a failed read lets scans through). Branches
`feat/sta-611-round-2` (backend, scanner, stacked on round 1) and `feat/sta-611-offline-setting`
(web). Migration 248. Ships with round 1 in scanner 2.4.0.

### Decisions

- Offline scanning becomes a business setting, on by default, the owner can switch it (Settings
  is owner-only; admins don't reach it).
  Settings explains the rules in plain lines (below). When it is off, phones stop offering it;
  scans already saved still count; the server refuses late scans made after the switch-off.
- Activity marks every late scan "made offline", with the time it arrived.
- Removed or paused staff (Harry, 7 Dec, after the round 2 security review): when the owner
  removes someone, the remove dialog asks with one ticked checkbox, "Count scans still on their
  phone". Kept: their late scans count only if dated inside the time they were allowed to scan
  (joined, not paused, not yet removed) and they arrive within 72 hours of the removal (security
  re-check: the box is ticked by default, so this bounds a removed person's reach). Unticked, or the employee left by themselves: none count.
  A paused employee's scans just wait on the phone and go through once unpaused (within 7 days).
- Locations for late scans (after the security review): a current member's late scan follows the
  live location rules, except a location closed or deleted since, which falls back to the shop's
  only open location, else the member's only assigned one. A removed member's counted scan is
  placed the same way and is never refused for location.
- Earning limits: a late scan can't go over the limit of the day it was made, or of the day it
  is sent (every role). Partial fit takes the smaller room. A late scan uses up both days: it is
  counted in the day it was made and the day it arrived (`transactions.received_at`).
- Phones load scannable locations for every shop the employee belongs to.
- Per employee (Harry, 7 Dec): a switch per member on the Team page, owner-only, on by default.
  Offline saving needs both the business switch and the member's switch on. Same timing rule as
  the business switch: scans saved before it was turned off still count.
- Rewards stay online only; the setting text says why. Offline rewards = STA-620, not built.

### The rules a business reads (draft; final copy through stampeo-copywriting)

1. With no connection, scans are saved on the employee's phone and sent automatically when it's back.
2. A scan counts at the time it was made, and shows in Activity marked "made offline".
3. The phone keeps unsent scans for 7 days and reminds the employee to reconnect.
4. Rewards need a connection: without one, the phone can't check what the customer has.
5. A paused employee's scans wait until you unpause them. When you remove someone, you choose
   whether the scans still on their phone count.
6. A scan made offline counts toward your earning limit both when it was made and when it arrives.
7. If you turn offline scanning off, scans already saved on phones still count.
8. You can also turn it off for one employee from the Team page.

### Contract (all three apps)

- Business object (dashboard GET and the scanner's memberships list): `settings.offline_scans_enabled`
  (bool, absent = true) and `settings.offline_scans_off_since` (ISO or null). Both are platform keys:
  the generic settings save can't write them, and a save that sends back what it read still works.
- `PUT /businesses/{business_id}/offline-scanning` `{enabled}` → owner only → `{enabled, off_since}`.
- `DELETE /memberships/{membership_id}?count_unsent_scans=true|false` (absent = false; self-leave
  never counts).
- Membership object (scanner memberships list and dashboard team list): `offline_scans_enabled`
  (bool, default true) and `offline_scans_off_since` (ISO or null).
- `PUT /memberships/{membership_id}/offline-scanning` `{enabled}` → owner only →
  `{enabled, off_since}`. Late scan from a member switched off with `scanned_at >= off_since` →
  422 `OFFLINE_SCANS_OFF` (same code as the business switch).
- Late scan while the setting is off and `scanned_at >= off_since` → 422 `OFFLINE_SCANS_OFF`.
- Activity rows: `offline: true` and `received_at` (ISO) on late scans; absent on live ones.

### Acceptance criteria

- AC24: Given offline scanning is off since T, when a late scan made at T+1 min arrives, then 422
  `OFFLINE_SCANS_OFF` and nothing is written; a late scan made at T-1 min credits.
- AC25: Given an owner turns the setting off then on, then `off_since` is set then cleared, and only
  the owner can call the endpoint (an admin or a scanner gets 403); the generic settings save can't
  change either key and still succeeds when it echoes them back.
- AC26: Given a member removed at T with "count" ticked, when their late scan made at T-1 h arrives,
  then it credits under their name with placement by the rule above; made at T+1 min, before they
  joined, or while they were paused → 403, nothing written. Unticked or self-leave → every late scan
  403. A paused member's late scan gets `MEMBER_PAUSED` and waits on the phone; after unpausing it
  credits. A live scan from a removed or paused member is refused exactly as today.
- AC27: Given a current member's late scan, then live location rules apply, except a location
  closed since, which falls back as above; a removed member's counted scan is placed by the rule
  and never refused for location; live scans keep today's rules.
- AC28: Given a daily limit of 1, a customer stamped online today, and a late scan from yesterday
  with yesterday empty, then `EARNING_CAP_REACHED`; with today empty and yesterday full, the same;
  with both empty, it credits; a partial fit credits the smaller room.
- AC29: Activity and a customer's history show "made offline" and the arrival time (viewer's time
  zone) on late scans only.
- AC30: Settings shows the switch and the rules to the owner, in en, fr, es, pl; turning it
  off asks nothing, takes effect at once, and the rules text stays visible.
- AC31: Given the setting is off for the shop or the employee, then the scanner offers no offline
  screen and no "Save for later" (an error says offline scanning is off for them); saved scans still send; `OFFLINE_SCANS_OFF` → not added
  with a reason. A cached setting is used offline.
- AC32: Given the employee belongs to several shops, when memberships load online, then each
  shop's scannable locations are cached (up to 20 shops).
- AC33: Given the owner turns offline scanning off for one employee at T, then that employee's phone
  stops offering it (the others keep it), their late scan made after T gets `OFFLINE_SCANS_OFF`,
  one made before T credits; only the owner sees and can change the switch (admin 403); a removed
  member's "count" never counts scans made after their own switch-off.

### Edge cases

- Turned off, then on again before a phone's scans arrive: they credit (the setting is on now).
  Accepted: phones that knew it was off never saved any.
- A removed employee kept with "count" changes the phone clock to inside their allowed time:
  accepted risk within 7 days, by the owner's choice; the scans arrive marked "made offline" and
  can be voided. Unticked closes it completely.
- A member removed then re-added: the current membership decides, as today. A current member's
  late scan dated before they joined → 422 `SCANNED_AT_INVALID`.
- A current member whose location assignment changed before the scan was sent: refused like a live
  scan ("not added"). Accepted: the alternative let unassigned staff skip location rules.
- A removed member's credited scan whose answer was lost: the retry gets 403, not `replayed`, so the
  phone shows "not added" for a scan that counted. Rare; accepted, noted in the PR.
- Account deletion purges the removal history with the business; a deleted user's rows go with them.

## Docs decision

Phase 7, 2026-12-07. Behaviour changed: yes (scanning offline). New option: yes (turn on
reminders). Copy changed: yes (new offline strings). Pricing or gating: no (every plan, as the
pricing page already says). So the stampeo-help-docs skill runs, but at release: the help page
"Scan without a connection", the STA-574 fix, the staff email copy (STA-544 now says it needs a
connection), showcase pricing "soon" → included and `llms.txt` all wait until scanner 2.4.0 is
live in both stores, tracked as a follow-up issue. Nothing is documented before then.
