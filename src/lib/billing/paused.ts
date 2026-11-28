import type { Business, Membership } from "@/types/api";

type Role = Membership["role"] | null | undefined;

/** Who the blocked screen is talking to: people who can fix it, and people who cannot. */
export type BillingPausedAudience = "manager" | "scanner";

/**
 * Whether the business is blocked because its free trial ended without a card.
 *
 * The backend's `trial_expired` is the only signal. A payer who missed a
 * payment is not flagged, so they keep the per-scan error instead of a screen,
 * and an older backend that omits the flag reads as not blocked.
 */
export function shouldShowBillingPaused(
  business: Pick<Business, "trial_expired"> | null | undefined,
): boolean {
  return business?.trial_expired === true;
}

/** Owners and admins are told where to choose a plan; everyone else, who to ask. */
export function billingPausedAudience(role: Role): BillingPausedAudience {
  return role === "owner" || role === "admin" ? "manager" : "scanner";
}

/** `stamp` namespace key for a BILLING_REQUIRED answer on a business that is not blocked. */
export function billingRequiredErrorKey(role: Role): string {
  return billingPausedAudience(role) === "manager"
    ? "errors.billingRequiredManager"
    : "errors.billingRequired";
}
