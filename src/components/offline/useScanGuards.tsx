import { useEffect, useState, type ReactNode } from "react";
import { useOfflineQueue } from "@/contexts/offline-queue-context";
import { useConnectivity } from "@/hooks/useConnectivity";
import { rewardsGate } from "@/lib/offline/save-decision";
import { DuplicateScanWarning } from "./DuplicateScanWarning";
import { RewardsNeedConnectionNote } from "./RewardsNeedConnectionNote";

/**
 * What the online scan screens owe the offline queue: reward controls go dead
 * when the connection drops under an open screen, and a card with a scan still
 * waiting on this phone gets a warning before it is scanned again.
 */
export function useScanGuards(card: { businessId: string; enrollmentId: string }) {
  const { isOnline } = useConnectivity();
  const { findWaitingForCard } = useOfflineQueue();
  const [hasWaitingScan, setHasWaitingScan] = useState(false);

  useEffect(() => {
    let active = true;
    findWaitingForCard(card.businessId, card.enrollmentId)
      .then((found) => active && setHasWaitingScan(found !== null))
      .catch((error) => console.warn("[offline] card lookup failed:", error instanceof Error ? error.message : error));
    return () => {
      active = false;
    };
  }, [findWaitingForCard, card.businessId, card.enrollmentId]);

  const gate = rewardsGate({ online: isOnline });
  const rewardsNote: ReactNode = gate.showNote ? <RewardsNeedConnectionNote /> : null;
  const waitingWarning: ReactNode = hasWaitingScan ? <DuplicateScanWarning /> : null;

  return { rewardsLocked: !gate.canRedeem, rewardsNote, waitingWarning };
}
