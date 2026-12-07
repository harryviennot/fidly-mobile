# STA-611 stage 3b: offline scan screen, queue runtime, strip, reminders, background task

Worktree: `/Users/harryviennot/LocalDocuments/fidelity/scanner-app/.claude/worktrees/sta-611`,
branch `feat/sta-611-offline-scans` (stage 2 is already committed here). Commit there, never
push, no PR. Read first: `plan.md` (UX decisions and AC9 to AC22), `context.md`, the stage 2
modules in `src/lib/offline/` (types, queue-store, drain, send-request, reminder-schedule,
constants), the `stampeo-ux-ui` skill with `references/scanner-app.md`, and the
`stampeo-copywriting` skill before the first string.
Stage 3a runs in parallel in another worktree and owns `src/contexts/auth-context.tsx`,
`business-context.tsx`, `location-context.tsx`, `src/lib/auth/*` and `docs/qa/session.md`: do
not edit those. Read the signed-in user from `useAuth()` as today; 3a keeps `user.id` the same
in its offline session.

## Work

1. Connectivity: `src/hooks/useConnectivity.ts` over NetInfo (`isOnline`, with "unknown" treated
   as online so a captive portal falls back to the request's own failure).
2. Queue runtime: `src/contexts/offline-queue-context.tsx`, mounted in `_layout.tsx` inside the
   auth and business providers. It owns one `createQueueStore` (with `createEncryptedStore` over
   the same storage pair the session uses), exposes the employee's waiting and not-added scans,
   the live progress, `save(scan)`, `remove(key)`, `clearForSignOut()`, and runs `drain` with
   `sendQueuedScan` on: app start, reconnect, foreground, a scan screen closing, and every 2 min
   while the last run ended `retry_later` and the phone is online. "A scan screen is open" comes
   from `stamp/[id].tsx` mount/unmount (a ref the provider reads; `ScanLockProvider` is
   route-level, so the provider cannot read it). Web: the provider is inert.
3. Background task: `src/lib/offline/background-task.ts`, `TaskManager.defineTask` at module top
   level, imported at the top of `src/app/_layout.tsx`. It reads the signed-in user id from the
   stored supabase session, runs `drain` with a short `maxPauseMs`, then reschedules or cancels
   reminders. Registered while scans wait, unregistered when the queue is empty (the provider
   calls it on every change). The foreground and background loops share stage 2's lock.
4. Reminders: `src/lib/offline/reminders.ts` over `expo-notifications`. Local only, no push
   token. Permission asked the first time a scan is saved offline, never at launch; refused =
   never schedule. On app background with waiting scans, schedule `reminderSchedule(...)` under
   fixed identifiers (replace, never stack); any drain that empties the queue cancels them all.
   Tapping one opens the lobby. Android channel with a plain name. Configure the
   `expo-notifications` plugin in `app.config.ts` with a monochrome Android icon if one exists
   in `assets/`; otherwise say so in your report. The iOS push entitlement it adds is accepted.
5. Offline scan screen: `src/components/offline/OfflineScanScreen.tsx`, shown by
   `stamp/[id].tsx` BEFORE its load-error screen when the phone is offline (skip the customer
   load entirely) or the load fails unreachable or timed out. Program type from the cached
   design (`useTheme().design.card_type`); none cached = one line saying a connection is needed
   once. Stamps: reuse `StampStepper` (max from the design). Points: reuse `Keypad` for the
   amount. One primary 68px block "Save scan" at the bottom; the location picker exactly as the
   online flow requires it; "Rewards need a connection" line; the same-card warning
   (`findRecentForCard`); the 200 limit refusal. Saved state: a check, "saved on this phone, N
   waiting", then back to the camera the way the online success does.
6. Online flows: `StampFlow.tsx` (1265 lines) and `PointsFlow.tsx` (1157) get a hook call, not a
   feature. A mutation failing `NETWORK_UNREACHABLE` saves the scan with the SAME key from the
   ledger (`src/api/idempotency.ts`) and shows the saved state. A timeout whose reconcile ends
   `unknown` adds a "Save for later" action that does the same. Never offline for redeem.
7. Strip: `src/components/offline/OfflineStatusStrip.tsx` under the business banner on
   `scan.tsx` and on the lobby. States: offline / N waiting / sending (count ticks down over a
   progress fill) / N not added (warning) / N sent with a check for 2 s, then it folds away.
   44pt row, theme colours, `constants/motion.ts` easing only, `expo-haptics` success at the
   end. Tap opens `PendingScansSheet.tsx` (`BottomSheet`): waiting and not-added rows (time, +N
   stamps or amount, translated reason or note), a remove action on not-added rows.
8. Sign-out (`src/hooks/use-sign-out.ts`): with waiting scans, ask first via the alert context
   (they will be deleted); confirm → `clearForSignOut()` and cancel reminders, then sign out.
9. Strings: a new `offline` namespace in en, fr, es, pl (register it in `i18n.ts`), reason and
   note codes from stage 2's `NotAddedReason` / `RetryNote`, plurals via `selectPluralForm`.

## Tests first

Pure logic goes in `src/lib/offline/` with `bun test` (strip state from queue + progress,
reminder replace/cancel decisions, which failure of a flow saves offline). Wiring is pinned by
source-reading invariant tests, as `scan-flow-invariants.test.ts` does: `[id].tsx` checks
offline before the error screen; both flows save with the ledger key; the task is defined at
module scope and imported by `_layout.tsx`; sign-out asks when scans wait; no redeem path
reaches the queue. The catalog parity test must cover the new namespace.

## Verify (this stage only)

Your tests plus `src/components/confirmation` and `src/locales` tests, `npx tsc --noEmit`, and
eslint on the touched paths. No simulator run: the coordinator does the device checkpoint.
Commit only your paths, no co-author trailer. Report: summary, the provider API, deviations,
anything you could not verify without a device, test counts, `git diff --stat e76c3df`.
