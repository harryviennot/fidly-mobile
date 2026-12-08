import { useBusiness } from "@/contexts/business-context";
import { offlineAllowed } from "@/lib/offline/offline-setting";

/** Whether the current employee may scan offline at the current shop (both owner switches on). */
export function useOfflineAllowed(): boolean {
  const { currentBusiness, currentMembership } = useBusiness();
  return offlineAllowed(currentBusiness, currentMembership);
}
