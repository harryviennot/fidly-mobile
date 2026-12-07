CASE: SES-05 neighbourhood (online cold start, expired access token): no runbook case yet
VERDICT: FAILED
SEVERITY: CORE
RUN: 2026-12-06, feat/sta-611-offline-scans @ b0302db (3a merged), iOS simulator dev build
SURFACE: device build (iPhone 17 Pro simulator, iOS 26), API https://api.dev.stampeo.app
ACCOUNT: `lea@patoune.seed.stampeo.app` (session left on the simulator by an earlier build)

## Failed at

First launch of this build, online, with a stored session whose access token had expired.

## Expected

The lobby of Patoune (Léa's only shop), as on any online launch.

## Actual

1. An iOS "Apple Account Verification" system dialog covered the app; dismissed with "Not Now".
2. The app showed a full screen with only "An unexpected error occurred" and an orange pill "Retry".
3. Retry → the join screen "Enter your team code" (as if Léa had no shop).
4. Cancel on the join screen → Patoune's lobby, correct.
5. Killing and relaunching the app (token now fresh) → Patoune's lobby directly.

## Evidence

`F01-error.png` (step 2). Metro log at launch, in order:
`[API] API_BASE_URL: https://api.dev.stampeo.app`
`WARN [Auth] getAuthHeaders: no access token available`
`[Auth] event=TOKEN_REFRESHED, hasSession=true`
`[Auth] event=INITIAL_SESSION, hasSession=true`
JS bundling took 34 s on this launch (first build).

## State at time of failure

- Session: stored session from an earlier dev build of the same bundle id; access token expired.
- Preceding cases this run: none.
- Relevant data: first launch of the 2.4 build, so no offline identity cache existed yet.

## Aftermath

- RESET performed: none needed (relaunch recovered).
- Dependents skipped: none.
- Run continued: yes.

## Hypothesis (optional, clearly speculative)

The shop list was requested before the token refresh finished (the "no access token" warning),
and the failure was classified "other" rather than retried; or the 5 s restore-patience signal
opened an offline session during the slow first launch. Not reproduced yet on the main dev build.

## Outcome (coordinator, after the fix round)

Not reproduced. Fixed in 6d813a6: Retry no longer routes to `/join` while the retried load is in
flight (also on `origin/dev`); a read racing the session-key move could see no session (ours); the
offline welcome shortcut now needs `isConnected === false`, not only a failed reachability check
(ours). The first error screen is the "other" kind, most likely a transient 5xx from the dev API;
unconfirmed. Re-verify: a cold start with an expired token, online, a few times.
