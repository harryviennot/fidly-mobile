# STA-611 context (offline scans)

Worktrees: `scanner-app/.claude/worktrees/sta-611`, `backend/.claude/worktrees/sta-611`,
both on `feat/sta-611-offline-scans` from `origin/dev`. Plan: `plan.md` here.

## Scanner (Expo SDK 54, RN 0.81, no expo-updates: every change is a store build)
- Scan flow: `src/app/(protected)/scan.tsx` (QR = raw UUID, the enrollment id) →
  `src/app/(protected)/stamp/[id].tsx` (loads the customer, then `StampFlow` / `PointsFlow`).
- `StampFlow.tsx` (1265 lines) and `PointsFlow.tsx` (1157) are already oversized: add a hook
  call, never a feature. New UI goes in `src/components/offline/`.
- Transport: `src/api/fetchCore.ts` (`REQUEST_TIMEOUT`, `NETWORK_UNREACHABLE`, status 0),
  `src/api/scanRequests.ts`, `src/api/idempotency.ts` (client-key ledger, in memory per screen),
  `src/lib/client-key.ts`, `src/utils/scanRecovery.ts` (timeout reconcile), `src/utils/writeLock.ts`.
- State is plain React context (`src/app/_layout.tsx` provider order). Persisted today: business id,
  location id per business, one design (`theme_cache`, 24h, stale on error). Not persisted:
  memberships, locations, the user.
- Auth: `src/contexts/auth-context.tsx`, `src/lib/auth/*`. Read `docs/features/STA-497/` first.
  Never await inside an auth listener. Offline cold start = known gap SES-05 (`docs/qa/session.md`).
- Reuse: `BottomSheet`, `Keypad`, `StampStepper`, `PressableScale`, `auth-ui/BlockButton`,
  `AlertProvider`, `LocationPicker`, `src/lib/optional-native.ts`.
- Tests: `bun test src plugins`. Logic must stay free of react-native imports (see
  `src/locales/i18n-catalogs.test.ts`); wiring is pinned by source-reading tests
  (`scan-flow-invariants.test.ts`). Fake GoTrue: `src/lib/auth/fake-supabase.ts`.
- Locales: en, fr, es, pl; `stampeo-copywriting` skill for every string.
- UX: `stampeo-ux-ui` → `references/scanner-app.md` (68px blocks, one primary action, theme colours).

## Backend
- Live scan route: `app/api/routes/stamps.py` (`POST /stamps/{biz}/{id}`, 60/min per IP,
  `client_key` → `transactions.client_key`, unique per business, replay answers `replayed:true`).
- Crediting: `app/services/programs/service.py` (2129 lines: thread a parameter, put logic in a
  new module), RPC `add_progress_atomic` (migrations 180 + 183), flag `atomic_add_progress` (default on).
- Time seams that already exist: `earning_caps.py` (`now=`), `events.py` (`_in_window(event, now)`).
- `/sync` (`app/api/routes/sync.py`, `app/services/locations/queued_scans.py`) has no caller.
- Migration number: 246 (244 STA-604, 245 STA-605). Re-check before committing.
- Tests: `docker exec fidelity-backend-1 python -m pytest -q`, but the container mounts the MAIN
  checkout: test this worktree with a throwaway `docker run -v <worktree>:/app`.
