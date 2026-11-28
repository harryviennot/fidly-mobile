import { useCallback } from "react";
import { useBusiness } from "@/contexts/business-context";
import { billingRequiredErrorKey } from "@/lib/billing-paused";

/**
 * What a scan screen needs when the backend answers BILLING_REQUIRED.
 *
 * `errorKey` is the `stamp` copy for the current role. `noteBillingRequired`
 * re-reads the memberships: a trial that ended while the app was open turns
 * `trial_expired` on, and the screens then swap to the blocked state; any other
 * business keeps the inline error.
 */
export function useBillingGate() {
  const { currentMembership, refreshMemberships } = useBusiness();

  const noteBillingRequired = useCallback(() => {
    void refreshMemberships();
  }, [refreshMemberships]);

  return {
    errorKey: billingRequiredErrorKey(currentMembership?.role),
    noteBillingRequired,
  };
}
