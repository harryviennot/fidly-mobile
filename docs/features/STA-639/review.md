# STA-639 review

Branch `fix/sta-639-forgot-password`, reviewed at b45ccc9 (21 Dec 2026). Fix track; the diff touches the scanner's
auth context, so all three reviewers ran (coverage, quality, security).

## Coverage (coverage-auditor): NOTES ONLY

- Screens are covered by manual runbook cases SES-07..09 (bun cannot load react-native).
- No end-to-end proof of "open the link, set the password, sign in" (fixtures have no inbox). Outside pieces checked:
  the hook trusts `/xx/reset-password`, the showcase page verifies `token_hash` whatever the client flow.
- Untested by a case: offline errors on the reset form; resend after the countdown; the locale in `redirectTo`
  (falls back to English if the allow list rejects it); "I already have an account" carrying the address; the web scanner.
- Drift, intended: `classifyAuthError` now maps Supabase's per-address limit to `tooManyRequests` for every caller;
  `flexBasis: "auto"` on quiet buttons (all platforms, visual); the sign-up error box sits above the actions for every error.
- Runbook realism, fixed in round 2: SES-08 started from a member who still had a team (the real case was a removed
  member); SES-07 skipped the failed sign-in; SES-09 claimed more than it checked; rule 7 filed reports under STA-497.
- Gaps found: double tap could send twice (fixed, round 2); after a phone kills the app during the browser round trip,
  the address is gone and the parked code lasts 15 min (accepted: the employee types them again).
- Google/Apple-only account hitting "already an account" on join sign-up is offered sign-in and reset only (accepted:
  the reset lets them add a password; the provider chooser is one Back away when the screen wasn't seeded).

## Quality (code-quality-reviewer): 6 BLOCK, fixed in round 2

- BLOCK x5: comments that contradicted the code (login-phase.ts x2, login-phase.test.ts, login.tsx, ForgotPasswordForm.tsx).
- BLOCK: `src/lib` reached 32 entries; password-reset moved to `src/lib/auth/`.
- NOTE, fixed: duplicate URL test; two identical open-phase helpers merged.
- NOTE, left for later: the 60 s cooldown effect is duplicated in EmailSignUpForm and ForgotPasswordForm (a shared hook).
- File sizes fine: login.tsx 361, EmailSignUpForm 330, auth-context 498, ForgotPasswordForm 152.

## Security (security-reviewer): no BLOCK

- LOW, fixed in round 2: a second request within a minute showed "Too many attempts" for a real address and "sent"
  for an unknown one (an existence check). Supabase's per-address limit now shows the sent state on the reset path.
- Sound: `redirectTo` is a constant origin plus an allow-listed locale, and the backend only trusts the showcase reset
  page; `token_hash` is scrubbed from analytics and Sentry; no new logs; the password never carries between steps; the
  parked join code is untouched.
- Informational: after saving the password, the showcase page sends the browser to the dashboard, where a scanner
  employee meets the client-side RoleGuard (-> scanner welcome). Not a vulnerability; now part of SES-07.

## Waivers

None.
