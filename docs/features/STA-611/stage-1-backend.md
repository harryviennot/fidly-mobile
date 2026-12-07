# STA-611 stage 1: backend (scan time + delete /sync)

Repo/worktree: `/Users/harryviennot/LocalDocuments/fidelity/backend/.claude/worktrees/sta-611`,
branch `feat/sta-611-offline-scans` (already checked out). Commit there, never push, no PR.
Read first: `plan.md` and `context.md` next to this file (scanner worktree,
`docs/features/STA-611/`). This stage owns AC1 to AC8. Runs in parallel with a scanner stage
that never touches backend files.

## What the scanner will send (the contract this stage defines)

The scanner replays the normal live request `POST /stamps/{business_id}/{id}` (stamps, and
points via `amount`) with its original `client_key` and one new optional field:
`scanned_at`: ISO 8601 datetime WITH offset, the moment the employee saved the scan offline.
Error answers it must get: 422 `SCAN_TOO_OLD`, 422 `SCANNED_AT_INVALID` (same error envelope as
the route's other coded errors; read how `EARNING_CAP_REACHED` is raised in `stamps.py`).

## Work

1. `app/services/programs/occurred_at.py` (new, pure): `resolve_occurred_at(scanned_at, now)`.
   - `None` → `None` (live scan, nothing changes).
   - naive datetime, or more than 5 minutes after `now` → `ScannedAtInvalidError`.
   - between `now` and `now + 5 min` → `now` (clock skew).
   - older than `now - 7 days` → `ScanTooOldError`.
   - otherwise the value, in UTC. Constants `OFFLINE_MAX_AGE = 7 days`, `CLOCK_SKEW = 5 min`.
2. `StampRequest` gets `scanned_at: datetime | None`. The route resolves it before any work.
   A `scanned_at` on a non-scanner (dashboard) call → 422 `SCANNED_AT_INVALID`, nothing written.
   Find how `stamps.py` already tells scanner from dashboard calls (`source`, the
   `X-Client-Platform` header) and reuse that; say in your report which signal you used.
3. Thread `occurred_at` from the route through `add_progress` / `add_progress_async` to both
   crediting paths. `service.py` is 2129 lines: add the parameter, put any logic in
   `occurred_at.py` or the module that owns it.
   - Atomic path: new RPC param `p_occurred_at`. Pass it ONLY when not None, so live scans keep
     working against the old function if the app deploys before the migration.
   - Legacy path (`TransactionRepository.create`): same effect.
   - Effects when set: `transactions.created_at = occurred_at`; `metadata.offline = true`;
     `enrollments.last_activity_at = GREATEST(current, occurred_at)` (never moves back).
     Live scans: byte-for-byte unchanged.
4. Earning caps evaluate the window that CONTAINS `occurred_at` (`earning_caps.py` already takes
   `now=`). Check the sum query: today it reads `created_at >= window start` with no upper
   bound, which is only right when the window is the current one. A past window needs
   `created_at < window end` too. AC5 tests both directions.
5. Event modifiers: the events active at `occurred_at` (`events.py` `_in_window(event, now)`).
6. Migration `database/migrations/246_add_progress_occurred_at.sql`: first check that no file
   numbered 246 exists in this repo or its sibling worktrees (`../*/database/migrations`).
   `DROP FUNCTION IF EXISTS` the current `add_progress_atomic` signature, then `CREATE` it
   again with `p_occurred_at timestamptz DEFAULT NULL` as the last param. The body is the one
   from migration 183 with only the step 3 changes. Keep both signatures from coexisting, or
   PostgREST cannot choose. Re-issue the same GRANT/REVOKE lines 180/183 use. Never apply it to
   any Supabase instance: the coordinator does that.
7. Delete `POST /sync`: `app/api/routes/sync.py`, its `include_router` in `app/api/__init__.py`,
   `app/services/locations/queued_scans.py` if nothing else imports it, the unused
   `OfflineSync*` schemas, and the tests that only exist for them (`test_sync_tenant_scoping.py`,
   `locations/test_queued_scan_location.py`, the sync cases in `team/test_scan_activity.py`,
   `test_stamp_core_sync.py` and `levels/scan/test_level_up_message.py`). Retarget a case to
   the live route instead of deleting it when it guards a behaviour that still matters on the
   new path (scan counter goes up once per credited replay, level-up message on a replay).
   Keep the `offline_queue` table, the admin health chip and the `general.offline_sync`
   feature key: a follow-up drops them.

## Tests first

Write them, watch them fail for the right reason, then implement. Pure unit tests where
possible (style: `tests/test_program_engines.py`; fakes as in `test_stamp_core_sync.py`,
`test_add_progress_rpc_parity.py`, the earning-cap and events tests). Parametrize the
`resolve_occurred_at` bounds in one test. Start from tight real states: a card one stamp short
of a reward, a cap with one unit left. AC4 (same key replay with `scanned_at` → `replayed`, no
second row, no side-effect dispatch) is the most important test of the feature.

## Verify (this stage only)

Targeted tests plus anything you touched, in a throwaway container mounting THIS worktree (the
running `fidelity-backend-1` mounts the main checkout; never `docker cp` into it):
`docker run --rm -v "$PWD":/app -w /app --entrypoint python fidelity-backend -m pytest -q <files>`
Run without the local `.env` (CI has none). Then the whole suite once the same way, and report
the counts.

## Rules

Comments describe the code as it is, briefly; no STA ids or history. Commit only your own
paths (`git commit -- <paths>`), no co-author trailer. Report: summary, the scanner/dashboard
signal used for AC3, anything in the plan that turned out wrong, `git diff --stat` vs
`origin/dev`.
