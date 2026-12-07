import { useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useBusiness } from "@/contexts/business-context";
import { useLocation } from "@/contexts/location-context";
import { useOfflineQueue } from "@/contexts/offline-queue-context";
import { QUEUE_LIMIT } from "@/lib/offline/constants";
import { offlineAllowed } from "@/lib/offline/offline-setting";
import { newScanFromAttempt, offlineSaveDecision, type ScanAttempt } from "@/lib/offline/save-decision";
import type { MutationFailure } from "@/utils/apiErrors";
import type { ReconcileVerdict } from "@/utils/scanRecovery";
import { OfflineSavedScreen } from "./OfflineSavedScreen";

/** What the flow knows when its request failed. */
export interface FailedAttempt {
  failure: MutationFailure;
  /** What the follow-up read found, for a timed-out request. */
  verdict?: ReconcileVerdict;
  /** The key the request was sent under, from the screen's ledger. */
  clientKey: string | undefined;
  quantity?: number;
  amount?: number;
  /** When the employee pressed the button, epoch milliseconds. */
  startedAt: number;
  capOverride?: boolean;
}

/** When a scan request started and whether it carried a waived earning limit. */
export type AttemptStart = { startedAt: number; override: boolean };

export type OfflineOutcome =
  /** The scan is on the phone and the saved screen is showing. */
  | { kind: "saved" }
  /** The phone could not take it; the message says why. */
  | { kind: "refused"; message: string }
  /** The screen now offers "Save for later". */
  | { kind: "offered" }
  | { kind: "none" };

type Saved = { waiting: number };

/**
 * Lets a stamp or points flow fall back to the offline queue when its request
 * could not be answered. The flow calls `onFailure` from its failure handler and
 * draws `savedScreen` when `saved` is set; never used for a redemption, and
 * never when the shop turned offline scanning off.
 */
export function useOfflineSave(flow: { action: "stamp" | "points"; businessId: string; enrollmentId: string }) {
  const { t } = useTranslation("offline");
  const { selectedLocation } = useLocation();
  const { currentBusiness } = useBusiness();
  const { enabled, save: saveToQueue } = useOfflineQueue();
  const allowed = offlineAllowed(currentBusiness);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [pending, setPending] = useState<ScanAttempt | null>(null);
  const [saving, setSaving] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);

  const refusal = useCallback(
    (reason: "queue_full" | "storage" | "invalid") =>
      reason === "queue_full" ? t("screen.full", { count: QUEUE_LIMIT }) : t("screen.saveFailed"),
    [t],
  );

  const saveAttempt = useCallback(
    async (attempt: ScanAttempt): Promise<OfflineOutcome> => {
      const result = await saveToQueue(newScanFromAttempt(attempt));
      if (!result.ok) return { kind: "refused", message: refusal(result.reason) };
      setPending(null);
      setSaved({ waiting: result.waiting });
      return { kind: "saved" };
    },
    [saveToQueue, refusal],
  );

  const onFailure = useCallback(
    async (failed: FailedAttempt): Promise<OfflineOutcome> => {
      const decision = offlineSaveDecision({
        action: flow.action,
        failure: failed.failure,
        verdict: failed.verdict,
        capOverride: failed.capOverride,
        offlineAllowed: allowed,
      });
      if (decision === "never" || !enabled || !failed.clientKey) return { kind: "none" };

      const attempt: ScanAttempt = {
        action: flow.action,
        clientKey: failed.clientKey,
        businessId: flow.businessId,
        qrId: flow.enrollmentId,
        locationId: selectedLocation?.id,
        quantity: failed.quantity,
        amount: failed.amount,
        startedAt: failed.startedAt,
      };
      if (decision === "offer") {
        setOfferError(null);
        setPending(attempt);
        return { kind: "offered" };
      }
      return saveAttempt(attempt);
    },
    [flow.action, flow.businessId, flow.enrollmentId, enabled, allowed, saveAttempt, selectedLocation?.id],
  );

  const saveOffered = useCallback(async () => {
    if (!pending || saving || !allowed) return;
    setSaving(true);
    const outcome = await saveAttempt(pending);
    setSaving(false);
    setOfferError(outcome.kind === "refused" ? outcome.message : null);
  }, [pending, saving, allowed, saveAttempt]);

  /** A new attempt or a changed amount makes the offered scan stale. */
  const clearOffer = useCallback(() => {
    setPending(null);
    setOfferError(null);
  }, []);

  const savedScreen: ReactNode = saved ? <OfflineSavedScreen waiting={saved.waiting} /> : null;

  // An offer made before the owner turned offline scanning off is withdrawn.
  return { saved, savedScreen, offer: pending !== null && allowed, offerError, saving, onFailure, saveOffered, clearOffer };
}

export type OfflineSave = ReturnType<typeof useOfflineSave>;
