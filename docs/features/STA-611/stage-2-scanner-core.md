# STA-611 stage 2: scanner offline core (pure logic + native deps)

Repo/worktree: `/Users/harryviennot/LocalDocuments/fidelity/scanner-app/.claude/worktrees/sta-611`,
branch `feat/sta-611-offline-scans`. Commit there, never push, no PR.
Read first: `plan.md` and `context.md` in this folder. No UI and no strings in this stage. The
two stages after this one (3a session/background, 3b screens/notifications) build on what you
export, so keep the API small and documented by its types. A backend stage runs in parallel
and defines the server side described below.

## Server contract (from the backend stage)

A queued scan is sent as the normal live request `POST /stamps/{businessId}/{qrId}` with the
body the live flow builds (`buildStampBody` / `buildPointsBody` in `src/api/scanRequests.ts`)
plus `scanned_at` (ISO 8601 with offset), always with the scan's ORIGINAL `client_key`.
Answers: 2xx, including `replayed: true` = sent. 422 `SCAN_TOO_OLD` / `SCANNED_AT_INVALID`.
Existing codes: `CLIENT_KEY_CONFLICT` 409, `EARNING_CAP_REACHED` 409, `AMOUNT_REQUIRED` 400,
customer not found 404, `LOCATION_REQUIRED` / `LOCATION_NOT_PERMITTED`, `MEMBER_PAUSED` 403,
`BILLING_REQUIRED` 403, 401, 429 (60/min per IP), 5xx, and the transport's `REQUEST_TIMEOUT` /
`NETWORK_UNREACHABLE` (status 0, `src/api/errors.ts`).

## Work (all in `src/lib/offline/`, no react-native imports in logic files)

1. Constants: max age 7 days, queue limit 200 waiting scans, duplicate window 10 minutes.
2. Types: a queued scan carries `clientKey`, `userId`, `businessId`, `qrId`,
   `action: "stamp" | "points"`, `quantity?`, `amount?`, `locationId?`, `scannedAt` (ISO),
   `status: "waiting" | "not_added"`, `reason?` (stable reason code for the UI to translate),
   `note?` (why the last try is still waiting), `attempts`.
3. Queue store over an injected string storage, encrypted with the existing
   `createEncryptedStore` (`src/lib/auth/encrypted-store.ts`), one key per employee. Operations:
   enqueue (same `clientKey` twice = one scan; refuse past 200 waiting with a typed error),
   list for an employee (oldest first), remove, mark not added (reason), note a retry, expire
   (waiting scans older than 7 days → not added, reason `too_old`, never sent), clear an
   employee, find a waiting scan for the same card in the last 10 minutes. Corrupt or
   unreadable storage reads as an empty queue and is reported, never thrown at the UI.
4. Response classifier: send result → `sent` | `not_added(reason)` | `retry_later(note)` |
   `pause(ms)` | `stop`. Not added: 404, 409 (`CLIENT_KEY_CONFLICT`, `EARNING_CAP_REACHED`),
   `SCAN_TOO_OLD`, `SCANNED_AT_INVALID`, `AMOUNT_REQUIRED`, `LOCATION_*`. Retry later: 5xx,
   timeout, 401, 403 (`MEMBER_PAUSED`, `BILLING_REQUIRED`, removed). Pause: 429, for
   `Retry-After` when the transport can carry it (extend `ApiError` additively if needed),
   otherwise 60 s. Stop: `NETWORK_UNREACHABLE`.
5. Send loop: `drain({ store, userId, send, isScanActive, now, sleep, onProgress })`. Expires
   first, then sends waiting scans oldest first, one at a time, with the stored key and
   `scannedAt`; checks `isScanActive()` before each scan and stops (resumable) if a scan screen
   is open; follows the classifier; reports progress (`total`, `sent`, `remaining`) for the
   animation. One module-level single-flight lock: a second caller (foreground and background
   task) returns `busy` at once and never sends in parallel. `send` is injected; the real
   sender (`send-request.ts`, may import the api client) builds the body with the existing
   builders plus `scanned_at`.
6. Reminder schedule (pure): given the waiting count, the oldest `scannedAt` and now, the list
   of reminder times: +1 h, then every 24 h, the last one being the day before the oldest scan
   expires (kind `last`). Empty for an empty queue; nothing at or after expiry.
7. Offline launch decision (pure): given a cached identity (user id, memberships, scannable
   locations, last online time), whether a stored session exists, and now → `offline_session`
   (cache younger than 7 days) or `welcome`. Plus versioned serialize/parse for that cache
   (unknown version or corrupt → null).
8. Native deps for later stages, installed now so 3a and 3b don't both edit `package.json`:
   `npx expo install @react-native-community/netinfo expo-notifications expo-background-task
   expo-task-manager`. Add their config plugins to `app.config.ts` only where a plugin is
   required. Do not use them in code yet.

## Tests first

`bun test` (pure, fakes for storage, clock, sender and sleep). Cover real situations: a timed-out
scan saved then replayed answering `replayed` leaves the queue; two employees on one phone; 201st
scan refused; a scan 7 days + 1 minute old is never sent; 429 then success; a scan screen opening
mid-drain; foreground and background drains started together send each scan exactly once; the
reminder list for 1 scan saved now, and for a 6-day-old scan. Parametrize the classifier table.

## Verify (this stage only)

`bun test src/lib/offline` plus any test you touched, then `npx tsc --noEmit`. Commit only your
paths (`git commit -- <paths>`), no co-author trailer. Report: the exported API (one line per
export), deviations from this brief, `git diff --stat origin/dev`.
