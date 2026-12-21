import { resolveSupportedLocale } from "@/locales/supported";
import { classifyAuthError, type AuthErrorKey } from "@/lib/auth-errors";
import { SHOWCASE_BASE_URL } from "@/lib/onboarding-url";

/**
 * Where the link in a password reset email lands: the showcase's reset page in
 * the language the employee is already reading, so choosing a new password does
 * not switch language on them. The backend only trusts a redirect on the
 * showcase's own origin, so this is the one place the URL is built.
 */
export function buildPasswordResetUrl(language: string | null | undefined): string {
  return `${SHOWCASE_BASE_URL}/${resolveSupportedLocale(language)}/reset-password`;
}

/**
 * Whether a typed address is worth sending a reset request for: something@host.tld
 * with no spaces. Deliberately loose, Supabase has the final say; this only
 * saves a round trip for an empty field or an obvious typo.
 */
export function isPlausibleEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/** What a reset request amounts to for the screen: the sent state, or an error key. */
export type ResetRequestOutcome = "sent" | AuthErrorKey;

/**
 * Supabase answers a second request for the same address inside a minute with
 * a rate limit, and only for addresses that really received a link. Showing
 * that as an error would make a second tap a free check for whether an address
 * has an account (an unknown one gets a plain success again), so it reads as
 * sent. The project-wide email cap shares the code but sent nothing, so it stays
 * an error, as does every other limit.
 */
export function resetRequestOutcome(
  error: { message?: string | null; code?: string | null } | null | undefined
): ResetRequestOutcome {
  if (!error) return "sent";
  const message = (error.message ?? "").toLowerCase();
  const perAddressLimit =
    message.includes("you can only request this after") ||
    (error.code === "over_email_send_rate_limit" &&
      !message.includes("email rate limit exceeded"));
  return perAddressLimit ? "sent" : classifyAuthError(error.message, error.code);
}
