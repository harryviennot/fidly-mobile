# STA-639 context

Fix track, standard lane. Worktree `scanner-app/.claude/worktrees/sta-639`, branch `fix/sta-639-forgot-password` (from dev 21cfa1b).
Failure report: `failure-reports/01-no-way-to-reset-password.md`.

## Key files
- `src/app/(auth)/login.tsx` (333 lines): phases `choose` / `credentials` / `signup`; owns `email` state for sign-in, `enforceInviteOnly`, `codeParked`.
- `src/lib/login-phase.ts` (+ `.test.ts`): `AuthPhase`, `initialAuthPhase` (from `?phase=`), `backFromPhase`.
- `src/components/auth/EmailSignUpForm.tsx` (295 lines): own `email` state; `alreadyRegistered` -> `errors.emailExists`; `onSwitchToSignIn()` takes no argument today.
- `src/contexts/auth-context.tsx` (487 lines): `signIn`, `signUp`, `verifySignupOtp`, `resendSignupOtp`. No reset method.
- `src/lib/auth-errors.ts` (+ test): `classifyAuthError(message, code)` -> `errors.*` key (`tooManyRequests`, `networkError`, ...).
- `src/lib/onboarding-url.ts`: `SHOWCASE_BASE_URL = "https://stampeo.app"` + `resolveSupportedLocale` (from `src/locales/supported.ts`).
- `src/locales/{en,fr,es,pl}/login.json`; parity enforced by `src/locales/i18n-catalogs.test.ts`.
- `src/components/auth-ui` exports `AuthScreen`, `AuthTextField`, `BlockButton` (variants `primary`, `quiet`), `colors`, `spacing`, `type`.

## How the reset works server-side (do not change)
- `supabase.auth.resetPasswordForEmail(email, { redirectTo })` triggers the send-email hook (`backend/app/services/email/auth_emails.py`), which sends the branded email in the user's stored locale.
- The hook only trusts `redirectTo` when it is the showcase's `/(xx/)?reset-password` page on its own origin; anything else falls back to `{showcase}/reset-password`. So `https://stampeo.app/<locale>/reset-password` is safe in prod and harmless in dev.
- Same call as `web/src/app/(dashboard)/account/page.tsx` and showcase `lib/supabase/auth-provider.tsx`. Supabase answers success whether or not the address exists: never reveal it.
- Supabase rate-limits recover per address (~60 s): map it through `classifyAuthError`.

## Traps
- Every Supabase auth listener stays synchronous (STA-497). Don't add awaits in `onAuthStateChange`.
- Tests that import a module importing `react-native` break bun: keep testable logic in RN-free modules under `src/lib/`.
- The parked join code (`src/lib/pending-join-code.ts`) has a short TTL; never clear it in the reset path. After sign-in, `enforceInviteOnly` routes a memberless user to `/join`, which resumes it.
- Copy: read the `stampeo-copywriting` skill (en/fr/es/pl sections) before writing strings. FR: verify against existing `messages`/locale wording.
- Comments describe the code as it is now; no STA ids or history in code.

## Verify
`bun test src` (targeted files), `npx tsc --noEmit`, `npx expo lint`. Screens: Expo web build at 390x844 via Playwright.
