# STA-611 round 2, stage web: the offline scanning setting and the Activity mark

Worktree: `/Users/harryviennot/LocalDocuments/fidelity/web/.claude/worktrees/sta-611`, branch
`feat/sta-611-offline-setting` (from `origin/dev`). Run `bun install` first. Commit there, never
push, no PR.
Read first: `plan.md` section "Round 2" (decisions, the seven rules, contract, AC29 and AC30) in
`/Users/harryviennot/LocalDocuments/fidelity/scanner-app/.claude/worktrees/sta-611/docs/features/STA-611/`.
Then the `stampeo-ux-ui` skill with `references/web.md`, and the `stampeo-copywriting` skill
before the first string. A backend stage builds the API in parallel: code against the contract
in the plan; the endpoint won't exist on the dev API yet.

## Work

1. Settings: a new section "Offline scanning" in the business settings page
   (`src/components/settings/BusinessSettingsPage.tsx`, sections in
   `src/components/settings/sections/`, reuse `SettingsSection`). Owners and admins only (follow
   how other sections gate by role). One switch bound to `settings.offline_scans_enabled` (absent
   = on), saved with `PUT /businesses/{business_id}/offline-scanning` `{enabled}` through the
   existing API client; disabled while saving; an error toast on failure that restores the switch.
   Under it, always visible, "How offline scanning works": the seven rules from the plan as a
   short list, rewritten by the copywriting skill (plain, one line each, owner's point of view).
   Rule 4 says why rewards need a connection.
2. Activity: rows with `offline: true` show a small "made offline" mark and the time it arrived
   (`received_at`), in the viewer's time zone. next-intl's `format.dateTime` formats in the
   server's zone in prod: pass `browserTimeZone()` for clock times, as the scan-time code already
   does (find it). The row's main time stays the scan time. Field path: the backend stage reports
   it; assume `offline` and `received_at` on the activity item next to its existing fields, and
   keep the read in one place so a path change is one line.
3. Strings in en, fr, es, pl (`messages/{locale}/`), catalog parity kept.

## Tests

Tests first for the logic: the switch's value from settings (absent = on), the save call and its
rollback on error, the role gate, the Activity mark only on offline rows, and the arrival time in
the viewer's zone. Follow the existing `*.test.ts` / `*.dom-test.tsx` patterns next to the code.
No tests of classes or layout.

## Verify (this stage only)

Targeted tests, `bun run type-check`, `bun run lint` on touched paths. Screenshots at 390x844 and
1440x900 of the settings section (run the dev server per the project's notes; fixture password
`StampeoSeed!2026`, sign in as the dev fixture owner) and read them. The Activity mark can't show
real data until the backend lands: screenshot it from a test render or say so. Don't run
`bun run build` while a dev server runs. Commit only your paths, no co-author trailer. Report:
summary, screenshots' paths, test counts, `git diff --stat origin/dev`.
