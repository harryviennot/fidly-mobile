BRANCH: fix/sta-497-scanner-session (scanner-app) + fix/sta-497-local-signout (web, showcase, admin) + fix/sta-639-forgot-password (scanner-app)
SCOPES: scanner-app, web, showcase, admin
ENVIRONMENT: dev only. No migration. SES-01 temporarily lowers the access-token expiry on the DEV Supabase project. SES-07 and SES-08 make the dev backend send a password reset email to a fixture address (no inbox).

# Scanner Session Test Pass

Covers whether an employee stays signed in to the scanner: across token refreshes, after logging out somewhere else, across relaunches, and on access errors that are not about the session. SES-07 to SES-09 cover the other half: getting back in after forgetting the password. Work top to bottom. SES-01 is the one that matters most and the slowest (about 15 minutes of waiting), so start it first and run SES-03 and SES-04 on a second device while it waits.

---

## SETUP: Before you start

Everything below runs against dev. Nothing touches production. A native dev build is required for SES-01, SES-03 and SES-05: the web scanner keeps its session in cookies and does not use the code these cases protect.

### Where things live

| Surface | URL / Command | Notes |
|---|---|---|
| Scanner app (native) | `cd scanner-app && npm run ios:dev` or `npm run android:dev` | Dev build on a real phone. Metro prints `[Auth] event=…` lines; SES-01 reads them. |
| Dashboard | `https://app.dev.stampeo.app` | Built from web `dev`, or run the web worktree with `bun run publicdev`. |
| Supabase dev | dashboard of project `ysdpjxzldqwlmhlwzdaq` | Only SES-01 changes a setting here (R1). |

### Accounts

All accounts are dev fixtures seeded by `backend/scripts/reset_dev_fixtures.py`. Staff use the password `StampeoSeed!2026`.

| Use for | Account | Business / State |
|---|---|---|
| A one-shop scanner | `lea@patoune.seed.stampeo.app` | Scanner on Patoune (Starter, stamps). SES-01, SES-04. |
| A multi-shop user | the dev fixture owner (the script's `--owner`, a member of all six seeded shops; Harry signs in) | SES-02, SES-03. |
| An employee who forgot the password | `lea@patoune.seed.stampeo.app`, signed out | SES-07, SES-08. The address is a fixture with no inbox: confirm a send with `recovery_sent_at`, not by reading the email. |

### Reset recipes

**R1: Short access tokens** (SES-01 only)

In the dev Supabase dashboard, set the access-token (JWT) expiry to `300` seconds. **Afterwards set it back to `3600`.** Every dev session is affected while it is lowered, so tell anyone testing dev.

**R2: Put Léa back on Patoune** (after SES-04)

```bash
docker exec fidelity-backend-1 python scripts/reset_dev_fixtures.py seed --only patoune --no-strips --yes
```

Or invite `lea@patoune.seed.stampeo.app` again from Patoune's Team page and accept as Léa.

**R3: Fresh install** (when a case leaves the phone in a state you can't read)

Delete the app from the phone and reinstall the dev build. That clears the stored session and the stored shop.

### Known state before you start

- **New runbook:** these cases are new with STA-497. The causes were traced in code and covered by unit tests (`src/lib/auth/*.test.ts`, `src/contexts/business-selection.test.ts`, `src/utils/apiErrors.test.ts`); none has been run on a device yet. The React providers themselves (`auth-context`, `business-context`) have no component tests in this repo, so SES-03 and SES-06 are the only proof of their wiring.
- **iOS release:** the field reports (STA-439, DWICHBRO) are on iOS. A pass on Android does not prove the iOS store build has the fix; check App Store Connect shows the release live before closing STA-439.
- **Password reset (SES-07 to SES-09):** the reset link URL, the per-address rate limit rule and the form's navigation are covered by unit tests (`src/lib/auth/password-reset.test.ts`, `src/lib/login-phase.test.ts`); the forms themselves have no component tests, so these cases are the only proof of the screens. Supabase allows one reset email per address per minute. A second send inside that minute is answered with a rate limit, and the screen shows "Check your email" again for it, on purpose: an error there would tell anyone whether the address has an account.
- **Known gap (offline):** SES-05 records today's offline cold-start behavior. It is expected to fail until the offline scanner work; it is EDGE and must not block the release.

---

## SES: Staying signed in

Run SES-01 first. If it fails, the main fix did not work and the rest of the pass is secondary.

### SES-01: Scans keep working across token refreshes [BLOCKER]

| Field | Content |
|---|---|
| WHY | The scanner used to jam its own auth client at the first background token refresh; about an hour later every scan said the session had expired, and only a relaunch helped. This proves the app refreshes again and again while it stays open. |
| DEPENDS | none |
| ACCOUNT | `lea@patoune.seed.stampeo.app` |
| STEPS | 1. Apply R1 (300 s tokens). 2. Sign in to the native dev build as Léa and open the camera on Patoune. 3. Keep the app in the foreground with the screen awake (Settings → Display → Auto-Lock: Never, or keep tapping) for 12 minutes. 4. Scan a Patoune customer's card and add a stamp. 5. Watch the Metro log during the wait. |
| EXPECT | The stamp goes through. Metro shows `[Auth] event=TOKEN_REFRESHED` roughly every 5 minutes (at least twice). You do NOT see "Your session has expired. Sign in again to keep scanning." You do NOT land on the welcome screen. |
| RESET | Set the JWT expiry back to 3600 (R1). |

### SES-02: Logging out of the dashboard leaves the scanner signed in [CORE]

| Field | Content |
|---|---|
| WHY | Dashboard, showcase and admin sign-outs used the global scope, which revoked the same account's scanner sessions on every phone. Owners who scan themselves, and teams sharing one login, were sent back to the welcome screen. |
| DEPENDS | SES-01 (refreshes work; a revoked session only shows at its next refresh) |
| ACCOUNT | the dev fixture owner |
| STEPS | 1. With R1 applied (300 s tokens), sign in to the scanner as the owner and pick any shop. 2. On a laptop, sign in to `app.dev.stampeo.app` with the same account. 3. Log out of the dashboard (profile menu → Log out). 4. Keep the scanner open in the foreground for 6 minutes, so it refreshes its token at least once. 5. Scan a card. |
| EXPECT | The scan works and the scanner is still on the lobby. The dashboard tab is signed out. You do NOT see the scanner's welcome or sign-in screen. |
| RESET | Set the JWT expiry back to 3600 (R1) once SES-01 to SES-05 are done. |

### SES-03: A multi-shop user keeps their shop after a relaunch [CORE]

| Field | Content |
|---|---|
| WHY | The stored shop was wiped on every cold start, so people on several shops landed on the shop picker each time they opened the app, which felt like being logged out. |
| DEPENDS | none |
| ACCOUNT | the dev fixture owner (member of six shops) |
| STEPS | 1. Sign in to the native dev build. 2. On the shop picker, pick Lustre (any shop that is not first in the list). 3. Kill the app from the app switcher. 4. Relaunch it. |
| EXPECT | The app opens on Lustre's lobby. You do NOT see the shop picker. Then sign out from the lobby and sign in again: this time the shop picker appears (signing out forgets the shop). |
| RESET | None. |

### SES-04: A removed team member is told they have no access, not that their session expired [EDGE]

| Field | Content |
|---|---|
| WHY | Opening a scanned card mapped a 403 to "Your session has expired". The backend sends 403 when the employee is no longer on the team, has the wrong role, or the business is inactive. Signing in again fixes none of those. |
| DEPENDS | none |
| ACCOUNT | `lea@patoune.seed.stampeo.app` on the phone; the dev fixture owner on the dashboard |
| STEPS | 1. Sign in to the scanner as Léa on Patoune and leave it on the camera. 2. As the owner, remove Léa from Patoune's Team page on the dashboard. 3. On the phone, scan a Patoune customer's card. |
| EXPECT | The error screen says "You do not have access to this business. Ask the owner to check your invitation." (fr: "Vous n'avez pas accès à ce commerce…"). You do NOT see "Your session has expired". |
| RESET | R2. |

### SES-05: Opening the scanner with no connection [EDGE, known gap]

| Field | Content |
|---|---|
| WHY | Records today's behavior for the offline scanner work. With no network and an expired access token, supabase-js reports no session even though the refresh token is still stored, so the app shows the welcome screen. The fix belongs to the offline scanner, not to STA-497. |
| DEPENDS | SES-01 (a signed-in session exists) |
| ACCOUNT | `lea@patoune.seed.stampeo.app` |
| STEPS | 1. With R1 still applied, sign in as Léa, then background the app for 6 minutes (longer than the token). 2. Turn on airplane mode. 3. Kill and relaunch the app. 4. Note what you see. 5. Turn airplane mode off and kill and relaunch again. |
| EXPECT | Known gap: step 4 shows the welcome screen. After step 5 the app opens signed in on Patoune's lobby without typing a password (the stored session survived). You do NOT see the scanner asking for a password at step 5. |
| RESET | Set the JWT expiry back to 3600 (R1). |

### SES-06: Signing out with no connection still signs out of the phone [CORE]

| Field | Content |
|---|---|
| WHY | On a shared shop phone, a sign-out that could not reach Supabase used to keep the session in storage, so the next person to open the app was silently signed in as the employee who left. |
| DEPENDS | none |
| ACCOUNT | `lea@patoune.seed.stampeo.app` |
| STEPS | 1. Sign in to the native dev build as Léa and open Patoune's lobby. 2. Turn on airplane mode. 3. Sign out from the lobby and confirm. 4. Kill the app. 5. Turn airplane mode off. 6. Relaunch the app. |
| EXPECT | Step 3 lands on the welcome screen. After step 6 the app is still on the welcome screen, signed out. You do NOT see Patoune's lobby or Léa's name anywhere. |
| RESET | None. |

### SES-07: An employee who forgot the password asks for a reset from the sign-in screen [CORE]

| Field | Content |
|---|---|
| WHY | The email sign-in had no "Forgot password?". A signed-out employee who could not remember the password was stuck until someone sent the reset email by hand. |
| DEPENDS | none |
| ACCOUNT | `lea@patoune.seed.stampeo.app`, signed out |
| STEPS | 1. On the native dev build, signed out, tap "Sign in", then "Continue with email". 2. Type Léa's address in Email and a wrong password in Password, then tap "Sign In": the red box "Wrong email or password" shows. 3. Tap "Forgot password?" (under "Sign In"). 4. Read the Email field, then tap "Send the link". 5. Read the screen and wait 5 seconds. 6. On the dev Supabase project run `select recovery_sent_at from auth.users where email = 'lea@patoune.seed.stampeo.app'` (read-only). 7. Tap "Back to sign in". |
| EXPECT | Step 3: the Email field already holds Léa's address and the red box from step 2 is gone. Step 5: the title is "Check your email", the text says "If an account uses lea@patoune.seed.stampeo.app, we've sent it a link", and the quiet button reads "Send it again in 55s" or so, counting down and not tappable. Step 6: `recovery_sent_at` is within the last minute. Step 7: the sign-in form, with Léa's address still in Email, Password empty and no red box. You do NOT see the welcome screen or the chooser with the three providers. Not runnable here, because a fixture has no inbox: once the employee saves a new password on the showcase page, the browser goes to the dashboard, where a scanner employee lands on its scanner welcome page; she then returns to the app and signs in. |
| RESET | None. Léa's password is unchanged until the link in an email is used. |

### SES-08: Join sign-up with an address that already has an account offers a way forward [CORE]

| Field | Content |
|---|---|
| WHY | An employee removed from her team and re-invited with a fresh code entered her old address on "Create your account" and got a red box saying an account already exists, with nothing to tap except a link that opened an empty sign-in form. This proves the screen now offers signing in and resetting right there, that the parked team code survives the detour, and that signing in with her old password ends in joining the shop. |
| DEPENDS | none |
| ACCOUNT | `lea@patoune.seed.stampeo.app`, an existing account, signed out and removed from Patoune; the dev fixture owner on the dashboard |
| STEPS | 1. As the owner, remove Léa from Patoune's Team page (as in SES-04 step 2) and make a fresh Patoune team code. 2. On the native dev build, signed out, tap "Join my team", type the team code and submit: you land on "Create your account". 3. Fill Your name `Léa Test`, Email Léa's address, Password `StampeoSeed!2026`, and tap "Create my account". 4. Read the screen. 5. Change the last letter of the email. 6. Put Léa's address back, tap "Create my account" again, then tap "Forgot password?". 7. Read the Email field, tap "Send the link", then tap "Back to sign in". 8. Tap "Create an account" and read the subtitle. 9. Fill the same three fields, tap "Create my account", then tap "Sign in with this email". 10. Type `StampeoSeed!2026` as the Password and tap "Sign In", within 15 minutes of step 2 (the parked code expires after that). 11. Read the join screen, then tap "Join this team". |
| EXPECT | Step 4: a red box "There's already an account for this email." and right under it a primary "Sign in with this email" and a quiet "Forgot password?"; "Create my account" is gone. Step 5: "Create my account" and "I already have an account" are back. Step 7: the reset form already holds Léa's address; "Check your email" shows; after "Back to sign in" the sign-in form shows the address too, Password empty. Step 8: the subtitle still says "We've kept your code. Set this up and you're in." Step 9: the sign-in form with Léa's address in Email. Step 10: the app opens the join screen and looks the code up by itself, showing "Join Patoune?" with no code to type. Step 11: "You're in" and "You can start scanning at Patoune." You do NOT see an empty Email field at any step, the red box with only "I already have an account" to tap, or the sign-in form again after step 10. |
| RESET | R2 if Léa is not on Patoune at the end (she is, once step 11 succeeds). The team code is used by then: make a fresh one to run the case again. |

### SES-09: The reset screen answers the same for an address with no account [CORE]

| Field | Content |
|---|---|
| WHY | A reset form that answers differently for an address with no account lets anyone check whether a person works at a shop that uses Stampeo. Supabase answers success for an unknown address, and answers a second request for a real address inside a minute with a rate limit. The screen must show the same "Check your email" for the first send and for a re-send within a minute, for a real address and an unknown one alike. |
| DEPENDS | SES-07 (the screen to compare against) |
| ACCOUNT | `nobody.sta639@seed.stampeo.app`, which has no account, and `lea@patoune.seed.stampeo.app`, which has one |
| STEPS | 1. On the native dev build, signed out, tap "Sign in", "Continue with email", then type the unknown address in Email. 2. Tap "Forgot password?", then "Send the link". 3. Compare the screen with SES-07 step 5. 4. Tap the back arrow, then "Forgot password?" and "Send the link" again right away. 5. Tap the back arrow, replace the address with Léa's, tap "Forgot password?" and "Send the link"; then tap the back arrow, "Forgot password?" and "Send the link" again right away. 6. On the dev Supabase project run `select count(*) from auth.users where email = 'nobody.sta639@seed.stampeo.app'` (read-only). 7. Tap the back arrow, tap "Forgot password?", replace the address with `not-an-email` and tap "Send the link". |
| EXPECT | Steps 2 to 3: the same "Check your email" screen as SES-07, same wording and same countdown, with the unknown address in the sentence. Step 4: "Check your email" again, with no red box. Step 5: both sends for Léa's address show "Check your email" too. Step 6: the count is 0, so nothing was sent for the unknown address. Step 7: a red box "Enter a valid email address." above the button, and you stay on the form. You do NOT see "No account found", "User not found", "Too many attempts" or any wording that depends on whether the address exists. |
| RESET | None. |

---

## Execution rules (for the testing agent)

1. **Order.** Setup first. Then SES-01, then the rest; SES-03 and SES-04 can run on a second device while SES-01 waits. Keep R1 applied until SES-05 is done, then restore 3600 once. SES-07 to SES-09 start signed out and need no setup: run them last, or sign out from the lobby first.
2. **On BLOCKER failure:** write a failure report and stop: the main fix did not work.
3. **On CORE failure:** write a failure report, skip only its dependents, continue the run.
4. **On EDGE failure:** write a failure report, continue. SES-05 step 4 showing the welcome screen is the expected result, not a failure.
5. **On ambiguity:** consult WHY. If still ambiguous, report it as AMBIGUOUS with what you saw, so the runbook gets fixed.
6. **After any failure:** run the case's RESET before retrying or moving on.
7. **Reporting:** one failure report per failed case, using failure-report-template.md, filed in `docs/features/<issue>/failure-reports/` and as a comment on that issue, where `<issue>` is the one the case belongs to: STA-497 for SES-01 to SES-06, STA-639 for SES-07 to SES-09. Reference cases only by ID.
8. **Re-runs after fixes:** re-run the failed case and its dependents. Nothing else.
