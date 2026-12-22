CASE: none (support case, 21 Dec 2026; no runbook case covered it)
VERDICT: FAILED
SEVERITY: CORE
RUN: production store build, 21 Dec 2026
SURFACE: device build (iOS)
ACCOUNT: an employee of a Pro business (business A), email + password identity only, account created Sep 2026

## Failed at

Signed out of the scanner, the employee could not get back in: she did not remember her password.

## Expected

An employee whose account uses email + password can ask the app for a reset email,
exactly like "Forgot password?" on stampeo.app/login, then sign in with the new password.
When the join sign-up screen finds that the address already has an account, it offers
a way forward on that same screen: sign in with this email, or reset the password.

## Actual

1. Email sign-in (`src/app/(auth)/login.tsx`, phase `credentials`) shows Email, Password,
   "Sign In" and "Create an account". There is no "Forgot password?".
2. The owner made her a new join code. Entering it led to "Create your account"
   ("We've kept your code. Set this up and you're in."). Submitting her name, email
   and a password showed the red box "There's already an account for this email. Sign in
   instead." with nothing to tap but the existing "I already have an account" link at the
   bottom, which opens the empty email sign-in: back to step 1.
3. The owner asked Harry over WhatsApp how to reset it. Harry sent the reset email by hand.

## Evidence

WhatsApp screenshot from the owner (21 Dec, 12:26 CET): the sign-up screen with the
"already an account" error. Prod: `auth.users.recovery_sent_at` set at 11:31 UTC after the
manual send; her only identity is `email`.

## State at time of failure

- Session: no session (signed out of the app, cause unknown)
- Preceding cases this run: none
- Relevant data: a fresh scanner join code for business A, pending, with her email on it.
  Her team membership had been removed (most likely by the owner while re-inviting).

## Aftermath

- RESET performed: reset email sent by hand (POST /auth/v1/recover).
- Dependents skipped: none
- Run continued: n/a

## Hypothesis (optional, clearly speculative)

Not a regression: the scanner never had a reset path. STA-246 added email sign-up to the
app but not recovery, and the dashboard and showcase each have their own.
