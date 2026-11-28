import { useState } from "react";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { PauseCircle } from "phosphor-react-native";
import { useBusiness } from "@/contexts/business-context";
import { billingPausedAudience } from "@/lib/billing-paused";
import { StatusScreen } from "@/components/confirmation/StatusScreen";

/**
 * The state a business is in when its free trial ended without a card: nobody
 * can stamp until the account is reactivated on the web.
 *
 * Owners and admins are told where to choose a plan, everyone else who to ask,
 * in words only: there is no link or button to pay (App Store rules on outside
 * purchases). The way out is a re-read of the business once it is fixed, or
 * another business when the person belongs to several.
 */
export function BillingPausedScreen() {
  const router = useRouter();
  const { t } = useTranslation("billing");
  const { currentBusiness, currentMembership, memberships, refreshMemberships } = useBusiness();
  const [checking, setChecking] = useState(false);

  const audience = billingPausedAudience(currentMembership?.role);
  const hasMultipleBusinesses = memberships.length > 1;

  const checkAgain = async () => {
    if (checking) return;
    setChecking(true);
    try {
      await refreshMemberships();
    } finally {
      setChecking(false);
    }
  };

  const check = {
    label: checking ? t("paused.checking") : t("paused.checkAgain"),
    onPress: checkAgain,
  };

  return (
    <StatusScreen
      icon={<PauseCircle size={48} color="#fff" weight="fill" />}
      iconColor="#D97706"
      title={t(`paused.${audience}.title`)}
      message={t(`paused.${audience}.body`, { business: currentBusiness?.name ?? "" })}
      // Several businesses: the likeliest next move is another one, so that is
      // the primary action and checking again is the quiet one.
      primary={
        hasMultipleBusinesses
          ? { label: t("paused.switchBusiness"), onPress: () => router.dismissTo("/businesses") }
          : check
      }
      secondary={hasMultipleBusinesses ? check : undefined}
    />
  );
}
