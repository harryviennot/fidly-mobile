CASE: F01 re-check (cold start online, "Known state") and OFF-07 precondition
VERDICT: FAILED
SEVERITY: CORE
RUN: 2026-12-08, feat/sta-611-offline-scans @ 5a426e5, iOS simulator dev build (iPhone 17 Pro), API http://localhost:8001
SURFACE: device build
ACCOUNT: `lea@patoune.seed.stampeo.app` (stored session from the previous QA run)

## Failed at

Known state, F01: "cold-start the app online ... lobby each time." One online cold start (Metro restart, terminate, relaunch).

## Expected

The lobby of Patoune (or the shop picker), still signed in.

## Actual

1. App opened on the welcome screen ("Let's get you scanning." with "Join my team" / "Sign in"), signed out, with a red toast "TypeError: Cannot create property 'user' on..." that stayed on screen.
2. Metro log: `ERROR [TypeError: Cannot create property 'user' on string '<binary garbage>']` from `_recoverAndRefresh (node_modules/@supabase/auth-js/dist/main/GoTrueClient.js:3803)`, then `[Auth] getAuthHeaders: no access token available`, `initial session: hasSession=false`, `event=SIGNED_OUT`.
3. The offline queue of the previous session (2 refused scans) was still on the phone and appeared after signing in again as the same account.
4. Signing in again with the password worked; the app then behaved normally for the rest of the run.

## Evidence

`F03-session-unreadable.png` (welcome screen with the toast). The garbage string printed in the log is the stored session value read back as ciphertext, not parsed JSON.

## State at time of failure

- Session: previously signed in as Léa on a build that had run the day before (7 Dec); the app had been left closed overnight.
- Preceding cases this run: none.
- Relevant data: the log shows the value Supabase got from storage was a string that is not JSON, so the encrypted session (key in the keychain) could not be decrypted or was returned still encrypted.

## Aftermath

- RESET performed: signed in again (no R1, the queue was emptied by Remove on the two refused scans).
- Dependents skipped: none.
- Run continued: yes.

## Hypothesis (optional, clearly speculative)

The session store returns the raw encrypted value when the keychain key is not readable (the keychain-class change, OFF-15 area), and auth-js then tries to set `user` on that string. An unreadable stored session should be treated as "no session" without an error toast, and the failure may be what F01 saw as "An unexpected error occurred".

## Outcome (coordinator, after f56af76)

Root cause (implementer): a session value read with a different key than the one that wrote it.
AES-CTR has no integrity check, so the wrong key gave bytes that supabase-js choked on. On this
simulator, the likeliest path is builds run out of order (an older store made a second key in the
default service while the 2.4 key sat in the after-first-unlock service). Two real races also
existed on `origin/dev` (two first writers each minting a key; a key minted next to a value it
can't open). The 2.3.x → 2.4.0 update path is proven safe by `session-key-upgrade.test.ts`.

Fix f56af76: v3 values carry an HMAC-SHA256 check (a wrong key reads as nothing, reported once);
no key is minted while a value exists (the old value is kept aside); writes to one item run in
order. Re-check on the simulator at f56af76, online cold start with a stored session from an
earlier build: signed in, lobby shown, no error. Security review of the crypto: requested.
