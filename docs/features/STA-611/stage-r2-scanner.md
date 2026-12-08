# STA-611 round 2, stage scanner: obey the setting, load every shop's locations

Worktree: `/Users/harryviennot/LocalDocuments/fidelity/scanner-app/.claude/worktrees/sta-611`,
branch `feat/sta-611-round-2` (stacked on round 1; already checked out). Commit there, never push.
Read first: `plan.md` section "Round 2" (contract, AC31, AC32) and `context.md` in
`docs/features/STA-611/`. Round 1 is in this branch: `src/lib/offline/{queue,send,reminders,identity}/`,
`src/components/offline/`, `src/lib/auth/offline-session.ts`. A backend stage builds the API in
parallel: code against the contract in the plan.

## Work

1. The setting: `business.settings.offline_scans_enabled` arrives in the memberships list
   (absent = on). Add it to the types, and make sure the offline identity cache keeps it, so the
   rule works offline from the last known value. One pure rule (e.g. `offlineAllowed(business)`),
   tested, read wherever offline saving is offered: the offline screen in `stamp/[id].tsx`,
   `useOfflineSave` (unreachable → save), and "Save for later". When it is off: the scan route
   shows today's error screen with the offline copy, and no save is offered. Scans already saved
   still send.
2. `OFFLINE_SCANS_OFF` (422) → not added, a new reason (e.g. `offline_off`), translated.
3. On an online memberships load, cache scannable locations for EVERY shop the employee belongs
   to, not only the selected one (through `identity/load-with-cache.ts`). Bounded and quiet: a
   failure for one shop doesn't fail the load.
4. Strings in en, fr, es, pl through the `stampeo-copywriting` skill.

## Tests first

The rule (on, off, absent, cached offline), the classifier row, "Save for later" and the offline
screen not offered when off (behavioural where the logic allows, a source pin only for wiring),
the prefetch (all shops cached, one failure tolerated).

## Verify (this stage only)

`bun test src plugins`, `npx tsc --noEmit`, eslint on touched paths. Commit only your paths, no
co-author trailer. Report: summary, test counts, `git diff --stat 281d934`.
