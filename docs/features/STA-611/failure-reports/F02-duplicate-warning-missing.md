CASE: OFF-06 (the same card twice within 10 minutes)
VERDICT: FAILED
SEVERITY: CORE
RUN: 2026-12-07, feat/sta-611-offline-scans @ 7a56682, iOS simulator dev build (iPhone 17 Pro)
SURFACE: device build, API pointed at an unreachable address (http://127.0.0.1:9) to simulate offline
ACCOUNT: `lea@patoune.seed.stampeo.app`

## Failed at

Step 2: "Scan card A again."

## Expected

"Step 2 shows a warning that this card already has a scan waiting (with how long ago); saving is
still allowed".

## Actual

1. Deep link `stampeo-scanner://stamp/<uuid A>` → offline screen → Save scan → saved, "1 scan waiting to be sent".
2. Back to the lobby: the strip reads "1 scan waiting to be sent"; the list shows "+1 stamp, 2:23 PM".
3. Deep link to the same uuid A again, about a minute later, then again after 8 s more: the offline
   screen shows no warning. Accessibility labels list: "+1 stamp", "Rewards need a connection.",
   "Save scan", "You're offline", nothing else.

On the build at b0302db (before the review fix round) the same steps showed the warning
(`F02-before.png`).

## Evidence

`F02-no-warning.png` (now), `F02-before.png` (b0302db). Metro log has no error; one warning:
"Background tasks are not supported on iOS simulators. Skipped registering task".

## State at time of failure

- Session: Léa signed in online earlier; app relaunched with the API unreachable (NetInfo says online).
- Preceding cases this run: OFF-01 steps.
- Relevant data: card id is a random UUID v4 not known to the server.

## Aftermath

- RESET performed: none yet (the scan is still waiting).
- Dependents skipped: none.
- Run continued: yes.

## Hypothesis (optional, clearly speculative)

The review round moved the lookup (`findRecentForCard` → controller / `queue/card-scans.ts`) and
the new UUID check; one of them may compare a different id or business than the one saved.

## Outcome (coordinator, re-run at 3700fcc)

Not a bug. Fresh card: saved 17:35:57, reopened 17:36:37 → the warning shows. The card from the
failed run (saved 14:23) reopened at 17:36 → no warning, and the new diagnostic logged
`{"sameCardOtherShop": 0, "sameCardOutsideWindow": 1}`. The first run's re-open came more than
10 minutes after its save (the machine was heavily loaded), so no warning was the designed
behaviour (AC14, 10-minute window). The simulator's status-bar clock is overridden and is not a
timestamp. Kept from the investigation: the miss diagnostic and the un-swallowed lookup error
(3700fcc), and `queue/duplicate-warning.test.ts`.
