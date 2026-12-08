BRANCH: feat/sta-611-offline-scans (scanner-app + backend)
SCOPES: scanner-app, backend
ENVIRONMENT: dev only. Backend migrations 247 and 248 (round 2: membership history) (`add_progress_atomic` gains `p_occurred_at`) must be applied to DEV first. Nothing here touches production.

# Offline Scans Test Pass

Covers an employee scanning with no connection: saving stamps and points on the phone, sending
them when the connection returns, what the strip and the list show, reminders, background
sending and opening the app offline. Work top to bottom. OFF-01 and OFF-02 gate everything: if
a scan can't be saved, or a saved scan doesn't arrive with its real time, stop.

---

## SETUP: Before you start

Everything runs against dev. A native dev build is required: the web scanner has no offline
mode (OFF-14 checks that it stays as it was). OFF-10, OFF-11 and OFF-15 need a real phone:
iOS simulators don't run background tasks and don't model airplane mode.

### Where things live

| Surface | URL / Command | Notes |
|---|---|---|
| Scanner (simulator) | `cd scanner-app/.claude/worktrees/sta-611 && npx expo run:ios` | "Offline" on a simulator = turn the Mac's Wi-Fi off once the app has loaded (Metro on localhost keeps working). |
| Scanner (phone) | dev build from the same worktree | "Offline" = airplane mode. |
| Backend with the branch | R0 | The running `fidelity-backend-1` mounts the main checkout, not this branch. |
| Dashboard | `https://app.dev.stampeo.app` → Activity | To read each scan's time. |

### Accounts

All accounts are dev fixtures seeded by `backend/scripts/reset_dev_fixtures.py`. Staff use the password `StampeoSeed!2026`.

| Use for | Account | Business / State |
|---|---|---|
| Stamps | `lea@patoune.seed.stampeo.app` | Scanner on Patoune (Starter, stamps, one location). |
| Points | `ines@vanity.seed.stampeo.app` | Scanner on Vanity (Starter, points, one location). |
| A card from another shop | any Vanity customer's pass QR | Used while signed in as Léa (OFF-08). |
| Owner view | the dev fixture owner (Harry) | Reads Activity, sets limits (OFF-12). |

### Reset recipes

**R0: Backend from this branch.** Apply `database/migrations/247_add_progress_occurred_at.sql`
to DEV. Then start a throwaway container from the backend worktree:
`docker run --rm -p 8001:8000 -v <backend worktree>:/app -w /app fidelity-backend:latest uvicorn app.main:app --host 0.0.0.0 --port 8000`.
Point the scanner's `EXPO_PUBLIC_API_URL` at `http://localhost:8001` (simulator) or a tunnel to
it (phone), and reload.

**R1: Empty the phone's queue.** Lobby → sign out → confirm "delete them" → sign back in. Or
delete and reinstall the app.

**R2: Read the scans a case made** (dev SQL editor):

```sql
SELECT created_at, type, stamp_delta, metadata->>'offline' AS offline, client_key
FROM transactions
WHERE business_id = (SELECT id FROM businesses WHERE slug = '<slug>')
ORDER BY created_at DESC LIMIT 10;
```

**R3: Remove a daily limit** (after OFF-12): owner dashboard → Program → earning limits → off.

**R4: Put Léa back on Patoune** (after OFF-19): `docker exec fidelity-backend-1 python scripts/reset_dev_fixtures.py seed --only patoune --no-strips --yes`, or invite `lea@patoune.seed.stampeo.app` again from Team.

### Known state before you start

- **New runbook (STA-611):** every case is new. The logic is covered by unit tests in
  `src/lib/offline/` and `src/lib/auth/` (scanner) and `tests/programs/test_offline_scan_*.py`
  (backend); none of it has run on a device yet, so surprises in EDGE cases are expected.
- **Retired elsewhere:** `POST /sync` is gone. Backend ST-11 (`stamps.md`) and TC-01 to TC-04
  (`tenant-isolation.md`) are retired; OFF-02 and OFF-08 replace them.
- **Opening the app offline** is SES-05 in `session.md`; OFF-07 only adds the scanning part.
- **F01 (cold start, expired token, online): fixed pending re-verification.** One run showed
  "An unexpected error occurred", then Retry led to the join screen. Retry is fixed and two
  related races too (6d813a6); the first error was not reproduced. Before OFF-01, cold-start
  the app online with an expired token (sign in, wait over an hour) three times: lobby each time.
- **Simulator notes (QA run 8 Dec):** the simulator's connectivity always reads online, so the
  offline strip never shows before a scan there; "offline" on a simulator = point the API at an
  unreachable address (or stop the backend), and resending happens on foreground or relaunch.
  The owner's switches reach a phone on sign-in, cold start, and (after the QA fix) on foreground
  after 5 minutes. A brand-new shop with no active card design can't save offline until the phone
  has seen its card once (dev's pass-type pool is often empty, so new dev shops can't activate one).
- **Android notification icon:** no Stampeo small icon exists yet, so Android shows a plain
  shape in the status bar. Not a failure of OFF-10.

---

## OFF: Scanning without a connection

### OFF-01: A stamp saved offline [BLOCKER]

| Field | Content |
|---|---|
| WHY | The whole feature: a scan with no connection must be kept, not lost on "Failed to load customer". |
| DEPENDS | none |
| ACCOUNT | `lea@patoune.seed.stampeo.app` |
| STEPS | 1. Online, open the lobby once. 2. Go offline. 3. The lobby and camera show the offline strip. 4. Scan a Patoune customer's pass. 5. Leave the stepper at 1, tap "Save scan". |
| EXPECT | The offline screen opens straight away (no 10 s wait, no customer name or balance), with the stamp stepper and one save block at the bottom. After saving: a check, "saved on this phone", "1 waiting"; back to the camera; the strip says 1 waiting. You do NOT see "Failed to load customer", a raw error code, or any reward to claim. |
| RESET | none (OFF-02 sends it) |

### OFF-02: The saved scan arrives with its real time [BLOCKER]

| Field | Content |
|---|---|
| WHY | A scan must count once, land on the customer's card, and show in Activity at the moment the customer was there, not when the phone got its connection back. |
| DEPENDS | OFF-01 |
| ACCOUNT | same as OFF-01 |
| STEPS | 1. Note the time of OFF-01's save. 2. Wait at least 3 minutes. 3. Go back online with the app open. 4. Watch the strip. 5. Run R2 for `patoune`. 6. Open Activity on the dashboard. |
| EXPECT | The strip shows "sending", the count goes down, then a check with "1 sent" for about 2 s, then it folds away (it slows to a stop; no bounce). R2 shows ONE new row with `created_at` at the save time (not the send time) and `offline = true`. Activity lists it at the save time. The customer's wallet card gets the stamp. You do NOT see two rows with the same `client_key`, or the strip stuck on "sending". |
| RESET | none |

### OFF-03: Points saved offline [CORE]

| Field | Content |
|---|---|
| WHY | Points shops enter a ticket amount; the server computes the points when the scan arrives. |
| DEPENDS | OFF-02 |
| ACCOUNT | `ines@vanity.seed.stampeo.app` |
| STEPS | 1. Online lobby once, then offline. 2. Scan a Vanity customer. 3. Type 12.50 on the keypad, save. 4. Online again. 5. R2 for `vanity`. |
| EXPECT | The offline screen shows the keypad and the amount, no points preview. After sending, one `points_earned` row at the save time, points computed from 12.50. You do NOT see a stamp stepper on this shop, or a points total on the offline screen. |
| RESET | none |

### OFF-04: Connection lost between the customer screen and the tap [CORE]

| Field | Content |
|---|---|
| WHY | The common real case: the customer loaded, then the wifi dropped before the tap. The scan must be saved with the SAME key, so it can never count twice. |
| DEPENDS | OFF-02 |
| ACCOUNT | `lea@patoune.seed.stampeo.app` |
| STEPS | 1. Online, scan a customer; the normal stamp screen opens with their name. 2. Go offline. 3. Tap add stamp. 4. Online again; let it send. 5. R2. |
| EXPECT | The tap ends on "saved on this phone", not on an error. After sending: exactly one new row. You do NOT see two rows, or a "try again" loop. |
| RESET | none |

### OFF-05: No rewards offline [CORE]

| Field | Content |
|---|---|
| WHY | The phone can't know what the customer holds; promising a reward offline would hand out something nobody recorded. |
| DEPENDS | OFF-01 |
| ACCOUNT | `lea@patoune.seed.stampeo.app`, a customer with a reward ready |
| STEPS | 1. Offline, scan that customer. |
| EXPECT | The offline screen says rewards need a connection. You do NOT see a redeem button, a reward list, or the held rewards tag. |
| RESET | none |

### OFF-06: The same card twice within 10 minutes [CORE]

| Field | Content |
|---|---|
| WHY | Offline, the employee sees no balance, so a double scan by mistake is easy. |
| DEPENDS | OFF-01 |
| ACCOUNT | `lea@patoune.seed.stampeo.app` |
| STEPS | 1. Offline, save a scan for card A. 2. Scan card A again. 3. Save anyway. 4. Scan card B. |
| EXPECT | Step 2 shows a warning that this card already has a scan waiting on this phone; saving is still allowed (step 3 adds a second waiting scan). Card B shows no warning. You do NOT see the save blocked. |
| RESET | R1 |

### OFF-07: Opening the app offline [CORE]

| Field | Content |
|---|---|
| WHY | Shops lose wifi for a whole morning; an employee opening the app must reach the camera. |
| DEPENDS | SES-05 (`session.md`) |
| ACCOUNT | `lea@patoune.seed.stampeo.app` |
| STEPS | 1. Online, open the lobby once. 2. Force quit. 3. Go offline. 4. Wait over an hour (the sign-in token expires), or run on the day after. 5. Open the app, scan a card, save. |
| EXPECT | The lobby of Patoune within a few seconds, then the camera; the scan saves as in OFF-01. You do NOT see the welcome screen, a 30 s spinner, or "NETWORK_UNREACHABLE". |
| RESET | none |

### OFF-08: A card from another shop [CORE]

| Field | Content |
|---|---|
| WHY | Offline, the phone can't tell whose card it is. The server must refuse it and the employee must see which scan was refused and why. |
| DEPENDS | OFF-02 |
| ACCOUNT | `lea@patoune.seed.stampeo.app`, a Vanity customer's pass |
| STEPS | 1. Offline, scan the Vanity pass, save. 2. Online again. 3. Tap the strip. 4. Remove the refused scan. |
| EXPECT | The strip ends on "1 not added" (warning colour). The list shows the scan's time, "+1 stamp" and a reason saying the card isn't from this shop. Remove empties the list and the strip folds away. R2 for `vanity`: no new row. You do NOT see the scan retried forever or counted anywhere. |
| RESET | none |

### OFF-09: Signing out with scans waiting [CORE]

| Field | Content |
|---|---|
| WHY | Signing out deletes what the phone holds; the employee must choose that knowingly, and the next person on the phone must never send someone else's scans. |
| DEPENDS | OFF-01 |
| ACCOUNT | Léa, then Inès on the same phone |
| STEPS | 1. Offline as Léa, save 2 scans. 2. Sign out. 3. Cancel. 4. Sign out again, confirm. 5. Online, sign in as Inès. |
| EXPECT | Step 2 asks once, naming 2 scans that will be deleted (one question, not two). Cancel keeps them. After confirming and signing in as Inès: no strip, nothing sent (R2 for `patoune`: no new rows). You do NOT see Léa's scans in Inès's list. |
| RESET | none |

### OFF-10: Reminder notifications [EDGE]

| Field | Content |
|---|---|
| WHY | Scans die after 7 days on a phone nobody reopens; the reminder is what brings the employee back. |
| DEPENDS | OFF-01 |
| ACCOUNT | Léa, on a real phone |
| STEPS | 1. Fresh install, sign in, airplane mode. 2. Save the first offline scan. 3. On the saved screen, tap "Turn on reminders" and allow notifications. 4. Leave the app (home screen). 5. Wait 1 hour, still offline. 6. Tap the reminder. 7. Online; let it send; wait another day. Variant: at step 3 do not tap it, save a second scan, and check the offer is back; then refuse at the system question and save a third. |
| EXPECT | The saved screen shows one short line and "Turn on reminders" under "Scan next customer", which stays the only primary block. The system question appears only when you tap it, never at launch and never by itself after a save. A reminder about 1 hour later says scans are waiting and to connect and open the app. Tapping opens the lobby. After the send empties the queue, no more reminders arrive. Without a tap, no reminder is ever shown and the offer returns on the next offline save. After a refusal the offer is gone, nothing is ever shown and saving still works. You do NOT see several copies of the same reminder. |
| RESET | R1 |

### OFF-11: Sending in the background on Android [EDGE]

| Field | Content |
|---|---|
| WHY | Background sending is best effort; on Android it should work within about 15 to 30 minutes. |
| DEPENDS | OFF-02 |
| ACCOUNT | Léa, on an Android phone |
| STEPS | 1. Offline, save a scan. 2. Leave the app (do not swipe it away). 3. Online. 4. Wait up to 30 minutes without opening the app. 5. R2. |
| EXPECT | The row appears without the app being opened, at the save time, and the pending reminder is cancelled. On iOS this is not expected to be timely (iOS decides, often overnight); do not fail the case on iOS timing. |
| RESET | none |

### OFF-12: A limit counts in the day the scan was made [EDGE]

| Field | Content |
|---|---|
| WHY | Earning limits must judge the day of the scan, not the day it arrived. |
| DEPENDS | OFF-02 |
| ACCOUNT | Owner on a Growth or Pro stamp shop (Aurevo), its scanner on the phone |
| STEPS | 1. Owner sets a limit of 1 stamp per day. 2. Online, stamp customer X once. 3. Offline, scan X again, save. 4. Online; let it send. |
| EXPECT | The second scan ends "not added" with a limit reason in the list. You do NOT see X get a second stamp that day. |
| RESET | R3 |

### OFF-13: Too old [EDGE, not run on a device]

A scan older than 7 days can't be produced on a device without changing the clock; the bounds
are pinned in `tests/programs/test_occurred_at.py` and `src/lib/offline/queue-store.test.ts`.
Not run.

### OFF-14: The web scanner is unchanged [CORE]

| Field | Content |
|---|---|
| WHY | Offline mode ships on the native apps only; the web build must not half-work. |
| DEPENDS | none |
| ACCOUNT | Léa, in the browser scanner |
| STEPS | 1. Open the web scanner, then disconnect the network. 2. Scan a card. |
| EXPECT | The same failure as before this branch. You do NOT see the offline strip, the offline screen or a "Save scan" button. |
| RESET | none |

### OFF-15: Locked iPhone after an update [EDGE]

| Field | Content |
|---|---|
| WHY | The session key moved to the keychain class readable after first unlock; an update must not sign anyone out, and a locked phone must still be able to send. |
| DEPENDS | SES-07 (`session.md`) |
| ACCOUNT | Léa, on an iPhone with the previous build installed and signed in |
| STEPS | 1. Install this build over the previous one. 2. Open: still signed in. 3. Offline, save a scan, lock the phone, plug it in, go online, leave it overnight. 4. Next morning, R2 before opening the app. |
| EXPECT | Step 2: signed in, no welcome screen. If iOS ran the task, the row is there at the save time; if not, it arrives as soon as the app opens. You do NOT see a sign-out. |
| RESET | none |

### OFF-16: A timeout that may have landed [EDGE]

| Field | Content |
|---|---|
| WHY | When a request times out and the check fails too, "Save for later" must reuse the same key, so the scan counts once whether or not the first try landed. |
| DEPENDS | OFF-02 |
| ACCOUNT | `lea@patoune.seed.stampeo.app` |
| STEPS | 1. Mac: Network Link Conditioner, a profile with 10 s+ latency. 2. Scan, tap add stamp. 3. When the screen offers "Save for later", tap it. 4. Remove the profile; let it send. 5. R2. |
| EXPECT | Exactly one row for that tap, whether the first try landed or not; if it had landed, the queued copy leaves as sent. You do NOT see two rows with one key, or two rows at all. |
| RESET | none |

### OFF-17: Offline scanning turned off by the owner [CORE]

| Field | Content |
|---|---|
| WHY | An owner who doesn't want scans made offline must be able to stop them, without losing scans already saved on phones. |
| DEPENDS | OFF-02 |
| ACCOUNT | Owner (Harry) on Patoune in the dashboard; Léa on the phone |
| STEPS | 1. Léa offline: save one scan. 2. Owner: Settings → Offline scanning → off. 3. Léa online once (the phone learns the setting), then offline again: scan a card. 4. Léa online: let the first scan send. 5. Owner: turn it back on. |
| EXPECT | Step 2: the switch turns off at once and the "How offline scanning works" text stays. Step 3: no offline screen and no "Save scan"; the old no-connection error shows. Step 4: the scan saved before the switch-off credits (R2). You do NOT see the offline screen while it is off, and you do NOT lose the scan saved before. |
| RESET | Step 5. |

### OFF-18: Activity marks scans made offline [CORE]

| Field | Content |
|---|---|
| WHY | The owner must be able to tell a late scan from a live one, and see when it arrived. |
| DEPENDS | OFF-02 |
| ACCOUNT | Owner (Harry) in the dashboard, on a phone-sized window and on desktop |
| STEPS | 1. Open Activity after OFF-02. |
| EXPECT | The OFF-02 scan shows at its scan time with a "made offline" mark and the time it arrived, in your time zone. Live scans above and below it have no mark. You do NOT see the arrival time as the row's main time. |
| RESET | none |

### OFF-19: Removing an employee: the owner decides about scans still on their phone [CORE]

| Field | Content |
|---|---|
| WHY | A customer must not lose a stamp because the employee who scanned them left, unless the owner doesn't trust that employee. |
| DEPENDS | OFF-02 |
| ACCOUNT | Léa on the phone; owner in the dashboard |
| STEPS | 1. Léa offline: save one scan. 2. Owner: Team → remove Léa; the dialog shows "Count scans still on their phone", ticked: keep it ticked. 3. Léa's phone online, app open. 4. R2 for `patoune`. 5. R4, then repeat steps 1 to 3 with the box UNticked. |
| EXPECT | Ticked: the scan credits under Léa's name at its scan time, marked "made offline". Unticked: it never credits (it stays waiting on the phone, then expires). Either way Léa can't scan live any more. You do NOT see the checkbox unticked by default. |
| RESET | R4. |

### OFF-20: A paused employee's scans wait until the pause ends [EDGE]

| Field | Content |
|---|---|
| WHY | Pausing stops scanning now; scans saved before it must not be lost, and must not get through while the pause lasts. |
| DEPENDS | OFF-02 |
| ACCOUNT | Léa; owner |
| STEPS | 1. Léa offline: save a scan. 2. Owner: pause Léa. 3. Léa online, app open, wait 3 minutes. 4. Owner: unpause Léa. 5. Léa's app in the foreground again. |
| EXPECT | Step 3: the scan stays waiting (paused note in the list), nothing credits. Step 5: it credits at its scan time, marked "made offline". You do NOT see it credited while she is paused. |
| RESET | none |

### OFF-21: A late scan with no known location is placed, never lost [EDGE]

| Field | Content |
|---|---|
| WHY | A phone that never loaded a shop's locations must not lose its scans. |
| DEPENDS | OFF-02 |
| ACCOUNT | A scanner at a multi-location shop (Lustre, `marion@lustre.seed.stampeo.app`) |
| STEPS | 1. Sign in online (the phone loads every shop's locations). 2. Offline: save a scan without picking a location if the screen allows. 3. Online; let it send. 4. R2 for `lustre`. |
| EXPECT | The scan credits; its location is Marion's only assigned location if she has one, else empty. You do NOT see "not added" for a location reason. |
| RESET | none |

### OFF-22: Offline scanning turned off for one employee [CORE]

| Field | Content |
|---|---|
| WHY | An owner who doesn't trust one employee offline yet must be able to switch it off for that person only, without touching the rest of the team. |
| DEPENDS | OFF-17 |
| ACCOUNT | Owner in the dashboard; Léa on the phone; a second Patoune scanner if one exists, else skip step 4 |
| STEPS | 1. Léa offline: save one scan. 2. Owner: Team → Léa → offline scanning off. 3. Léa online once, then offline: scan a card. 4. Another employee offline: scan a card. 5. Léa online; let step 1's scan send. 6. As an admin (Lustre's `driss@lustre.seed.stampeo.app`), open Team. |
| EXPECT | Step 3: no offline screen for Léa. Step 4: the other employee still gets it. Step 5: the scan saved before the switch-off credits. Step 6: the admin sees no offline switch. With the shop's own switch off (OFF-17), Léa's switch shows off and can't be changed. |
| RESET | Turn Léa's switch back on. |

---

## Execution rules (for the testing agent)

1. **Order.** Setup and R0 first. Then top to bottom; BLOCKER cases first unless DEPENDS says otherwise.
2. **On BLOCKER failure:** stop. OFF-01 and OFF-02 gate the whole pass.
3. **On CORE failure:** write a failure report, skip only its dependents, continue.
4. **On EDGE failure:** write a failure report, continue. These have never run on a device.
5. **On ambiguity:** consult WHY. If still ambiguous, report it as AMBIGUOUS.
6. **After any failure:** run the case's RESET before moving on.
7. **Reporting:** one failure report per failed case, using `failure-report-template.md`, in `docs/features/STA-611/failure-reports/`.
8. **Re-runs after fixes:** the failed case, its dependents, and anything "Known state" lists.
