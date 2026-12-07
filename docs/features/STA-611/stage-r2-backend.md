# STA-611 round 2, stage backend: the setting, fairness rules, Activity data

Worktree: `/Users/harryviennot/LocalDocuments/fidelity/backend/.claude/worktrees/sta-611`, branch
`feat/sta-611-round-2` (stacked on round 1; already checked out). Commit there, never push, no PR,
never apply migrations anywhere.
Read first: `plan.md` section "Round 2" (decisions, contract, AC24 to AC28) and `context.md`, in
`/Users/harryviennot/LocalDocuments/fidelity/scanner-app/.claude/worktrees/sta-611/docs/features/STA-611/`.
Round 1 is in this branch: `app/services/programs/occurred_at.py`, `scanned_at` on the stamp route,
`earning_caps.py` window logic, migration 247. A web stage and a scanner stage run in parallel
and code against the contract in the plan, so keep field names and codes exactly as written.

## Work

1. Migration `database/migrations/248_offline_scan_membership_history.sql` (idempotent):
   `memberships.paused_at timestamptz`; table `membership_removals (id, business_id → businesses
   ON DELETE CASCADE, user_id → users ON DELETE CASCADE, removed_at timestamptz NOT NULL DEFAULT
   now())`, index `(business_id, user_id, removed_at DESC)`, RLS on, service role only (copy the
   policy shape other service-only tables use). No backfill: a member paused today without a date
   is treated as paused since forever (late scans refused, as today).
2. Removal and pause write the history: every path that deletes a membership (the members route,
   self-leave if it exists, anything else you find; NOT the account purge, which deletes the
   business) inserts a `membership_removals` row first. Pausing sets `paused_at = now()`,
   unpausing clears it.
3. "Allowed when made" on `POST /stamps/{business_id}/{id}`, late scans only (`scanned_at` set):
   - paused member: accepted when `scanned_at < paused_at`; otherwise today's `MEMBER_PAUSED`.
   - no membership: accepted when a removal for (business, user) has `removed_at > scanned_at`;
     the scan is attributed to that user, acts with a scanner's rights, and is placed by item 5.
     Otherwise today's 403. Billing and checkout gates still apply to the business.
   - Live scans: byte-for-byte unchanged. The auth dependency must not get weaker for any other
     route; do the late-scan path as a narrow, separate dependency for this route only, and check
     everything BEFORE any write.
4. The setting:
   - `settings.offline_scans_enabled` (absent = true) and `settings.offline_scans_off_since`, both
     added to `PLATFORM_SETTING_KEYS` (`app/core/business_settings.py`). Check how the dashboard's
     generic settings save behaves today with `levels_enabled` echoed back, and make sure echoing
     these two unchanged values still saves (AC25).
   - `PUT /businesses/{business_id}/offline-scanning` `{enabled: bool}`: owner or admin only (reuse
     the existing role helper), writes both keys through the repository kwargs path, returns
     `{enabled, off_since}`. Off sets `off_since = now()`, on clears it.
   - Late scan while off and `scanned_at >= off_since` → 422 `OFFLINE_SCANS_OFF`, nothing written.
   - Both keys reach the scanner in its memberships list (`GET /memberships/user/{user_id}`) and
     the dashboard's business payload. Confirm the response models don't drop them.
5. Placement for late scans, a new module (e.g. `app/services/locations/late_scan_placement.py`;
   round 1's deleted `queued_scans.py` at `ac569978^` had the same rules): location missing or not
   usable by this member (or the member was removed) → the shop's only open location, else the
   member's only assigned location, else none. Never `LOCATION_REQUIRED` / `LOCATION_NOT_PERMITTED`
   for a late scan. Live scans keep today's rules.
6. Earning limits for late scans (every role): judge the window that holds `scanned_at` AND the
   current window; the scan credits only what fits in both (the smaller room), else
   `EARNING_CAP_REACHED`. Extend the existing window code; don't fork it.
7. Activity data: late scans record `metadata.received_at` (send time) next to `metadata.offline`,
   on both crediting paths. Find the endpoint the dashboard Activity page reads and expose
   `offline: true` and `received_at` on those rows (absent on live rows). Tell me the endpoint and
   field path in your report; the web stage needs them.

## Tests first

AC24 to AC28 each map to tests; start from tight real states (a cap with one unit left on each
day, a member removed one hour after the scan). Parametrize variants. Watch them fail first.

## Verify

Targeted tests in a throwaway container mounting this worktree, without `.env`:
`docker run --rm -v "$PWD":/app -w /app --entrypoint python fidelity-backend -m pytest -q <files>`.
Then the whole suite once (shard it if the machine is loaded). Prove migration 248 on a throwaway
`postgres:16` like 247 was (`scripts/verify_add_progress_concurrency.sh` shows how).

## Rules

Comments say what the code does now; no STA ids or history. `service.py` and `stamps.py` are
oversized: new logic goes in new modules. Commit only your paths, no co-author trailer. Report:
per item, the Activity endpoint and field path, test counts, `git diff --stat efa2ceb8`.
