# STA-611 QA run brief

You are the QA agent. You run cases from `docs/qa/offline.md` (OFF-01 to OFF-22) and report.
You NEVER edit product code, tests or migrations. You write one failure report per failed case
in `docs/features/STA-611/failure-reports/` (template:
`/Users/harryviennot/LocalDocuments/fidelity/.claude/skills/feature-workflow/templates/failure-report-template.md`,
next free number after F02), commit only those files (`git commit -- <paths>`, no co-author
trailer), and continue. Dev only. Never touch production, never use Harry's account or password.

## Environment (already up)

- Round 2 backend: `http://localhost:8001`. It's the backend worktree
  `backend/.claude/worktrees/sta-611`, run by
  `docker compose -f docker-compose.yml -f /private/tmp/claude-501/-Users-harryviennot-LocalDocuments-fidelity/ab7aaccb-3dde-4c4d-abff-2fab652b2c79/scratchpad/sta611-compose.yml` as container
  `sta611-backend`, on the DEV database. Migrations 247 and 248 are applied on dev.
  Read its logs with `docker logs sta611-backend`.
- Scanner: this worktree, iOS simulator `0476D737-AFB9-463F-819A-2DACDA6AAE03` (iPhone 17 Pro),
  dev build `com.hryvnt.stampeo.dev` already installed, signed in as Léa (Patoune).
  `.env.local` sets `EXPO_PUBLIC_API_URL=http://localhost:8001`.
  Start Metro with: `CI=1 npx expo start --dev-client --port 8091 --clear` (background). Then
  relaunch: `xcrun simctl terminate <udid> com.hryvnt.stampeo.dev` and
  `xcrun simctl openurl <udid> "exp+stampeo-scanner://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8091"`.
- **"Offline" on the simulator.** Never turn off the Mac's Wi-Fi: it kills this session.
  - Set `.env.local` to `EXPO_PUBLIC_API_URL=http://127.0.0.1:9`, restart Metro with `--clear`,
    and relaunch the app. The scanner then sees every request fail unreachable: that is the
    offline path. The shell's env does NOT beat `.env.local`, so edit the file.
  - Set it back to `http://localhost:8001` (and restart and relaunch) for "back online".
  - Delete nothing else.
- Driving the simulator: `axe` (`axe describe-ui --udid U`, `axe tap --label "..." --udid U`,
  `axe tap -x X -y Y`). The simulator keyboard is AZERTY, so `axe type` garbles text. To type,
  tap the field, `printf '%s' "text" | xcrun simctl pbcopy U`, then
  `axe key-combo --modifiers 227 --key 25 --udid U` (Cmd+V). Screenshots:
  `xcrun simctl io U screenshot <file>`. Read them.
- The simulator has no camera. Open a card's scan screen with
  `xcrun simctl openurl U "stampeo-scanner://stamp/<enrollment-id>"`.
- Real enrollment ids: sign in through the API as the business's admin or owner, then
  `GET http://localhost:8001/customers/{business_id}?limit=5`. Fixtures in
  `backend/scripts/dev_fixtures/matrix.py`; every staff password is `StampeoSeed!2026`.
  - Get a token through Supabase password sign-in. URL and anon key come from the scanner's
    `.env` (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`): read only those two
    lines, and never print the key.
  - Sign in once per account and reuse the token; Supabase rate-limits sign-ins.
- Database checks (recipe R2): there is no SQL access here. Use the API instead: the
  transactions list `GET /transactions/{business_id}` (it carries `offline` and `received_at`)
  and `GET /customers/{business_id}/{id}`.

## Owner-only cases

Every seeded shop is owned by Harry's real account, so no fixture can act as owner there. For
the owner steps (OFF-12, OFF-17, OFF-19, OFF-20, OFF-22) create ONE throwaway shop on dev,
owned by a seeded fixture account:
- name it "STA-611 QA (delete me)";
- use the API the dashboard's onboarding uses (read `backend/app/api/routes/businesses.py` and
  `onboarding.py`);
- add Léa or another fixture as its scanner through the team-code flow;
- add one or two customers through the same API the dashboard or showcase uses.

Do the owner actions (the switches, pause, remove with `count_unsent_scans`) through the API as
that owner. The dashboard screens are covered by tests and screenshots; skip clicking through
the web UI. If creating the shop needs something only Harry can do, stop those cases, mark
them BLOCKED with the reason, and do the rest.

## Order and scope

1. F01 re-check from "Known state": three cold starts online with an expired token aren't
   possible quickly. Do one online cold start and note it.
2. OFF-01 → OFF-09, OFF-14, OFF-16 (best effort: a 10 s+ latency without Network Link
   Conditioner may not be possible; say so), OFF-18 (as the Lustre admin
   `driss@lustre.seed.stampeo.app`, through the API rows), OFF-21 (Lustre,
   `marion@lustre.seed.stampeo.app`), OFF-13 (skip, unit-tested).
3. The owner cases on the QA shop: OFF-12, 17, 19, 20, 22.
4. SKIP, real phone only (Harry): OFF-10, OFF-11, OFF-15. Mark them SKIPPED (device).

Follow the runbook's execution rules. At the end, set `.env.local` back to
`http://localhost:8001`, stop Metro, and report:
- one line per case: PASS / FAIL (with the report id) / BLOCKED / SKIPPED;
- what you created on dev (the QA shop's id and its accounts);
- anything the runbook got wrong (AMBIGUOUS).
