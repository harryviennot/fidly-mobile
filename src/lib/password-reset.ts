import { resolveSupportedLocale } from "@/locales/supported";
import { SHOWCASE_BASE_URL } from "./onboarding-url";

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
