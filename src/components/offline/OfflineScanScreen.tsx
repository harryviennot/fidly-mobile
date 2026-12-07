import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { XIcon } from "phosphor-react-native";
import { useTheme } from "@/contexts/theme-context";
import { useLocation } from "@/contexts/location-context";
import { useOfflineQueue } from "@/contexts/offline-queue-context";
import { useScanLock } from "@/contexts/scan-lock-context";
import { useLockedDim } from "@/hooks/use-locked-dim";
import { BlockButton } from "@/components/auth-ui/BlockButton";
import { type as tokens } from "@/components/auth-ui/tokens";
import { Keypad } from "@/components/Keypad";
import { PressableScale } from "@/components/PressableScale";
import { AmountDisplay } from "@/components/confirmation/AmountDisplay";
import { SOFT_ENTER } from "@/components/confirmation/animations";
import { StampStepper } from "@/components/confirmation/StampStepper";
import { UNLOCK_AMBER, UNLOCK_TINT } from "@/components/confirmation/palette";
import { QUEUE_LIMIT } from "@/lib/offline/constants";
import type { QueuedScan } from "@/lib/offline/types";
import { mintClientKey } from "@/lib/client-key";
import { applyKeypadInput, getCurrencySymbol, getDecimalSeparator, parseAmount } from "@/utils/money";
import { maxStampQuantity } from "@/utils/stamps";
import { selectPluralForm } from "@/utils/plural";
import { OfflineSavedScreen } from "./OfflineSavedScreen";

interface OfflineScanScreenProps {
  businessId: string;
  /** The scanned QR value: the customer's enrollment id. */
  enrollmentId: string;
}

/**
 * The scan screen for a phone with no connection: stamps (the stepper) or points
 * (the keypad), one block to save the scan on the phone, and nothing about the
 * customer, because the phone knows nothing about them. Rewards are not offered.
 */
export function OfflineScanScreen({ businessId, enrollmentId }: OfflineScanScreenProps) {
  const { t, i18n } = useTranslation("offline");
  const { t: tStamp } = useTranslation("stamp");
  const { t: tCommon } = useTranslation("common");
  const { t: tLocation } = useTranslation("location");
  const { theme, design } = useTheme();
  const { selectedLocation, requiresLocation } = useLocation();
  const { save: saveToQueue, findRecentForCard } = useOfflineQueue();

  const programType = design?.card_type ?? null;
  const separator = getDecimalSeparator();
  const [quantity, setQuantity] = useState(1);
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ waiting: number } | null>(null);
  const [duplicate, setDuplicate] = useState<QueuedScan | null>(null);
  // One key per screen: pressing Save twice is one scan, not two.
  const keyRef = useRef<string | null>(null);

  // Leaving mid-save and rescanning would mint a new key for the same scan, so
  // every way out is shut while it runs: the X (dimmed), the swipe, the back button.
  const lockedDim = useLockedDim(saving);
  const { setLocked } = useScanLock();
  useEffect(() => {
    setLocked(saving);
    return () => setLocked(false);
  }, [saving, setLocked]);

  const parsedAmount = parseAmount(amount, separator);
  const maxQuantity = useMemo(
    () => maxStampQuantity({ totalStamps: design?.total_stamps ?? 10, currentStamps: 0, stackable: false }),
    [design?.total_stamps],
  );
  const missingLocation = requiresLocation && !selectedLocation;
  const canSave = !missingLocation && (programType === "points" ? parsedAmount > 0 : true);

  // The same card saved a few minutes ago is most likely a double scan.
  useEffect(() => {
    let active = true;
    findRecentForCard(businessId, enrollmentId)
      .then((found) => active && setDuplicate(found))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [findRecentForCard, businessId, enrollmentId]);

  async function handleSave() {
    if (saving || !canSave || !programType) return;
    setSaving(true);
    setError(null);
    try {
      keyRef.current ??= mintClientKey();
      const result = await saveToQueue({
        clientKey: keyRef.current,
        businessId,
        qrId: enrollmentId,
        action: programType === "points" ? "points" : "stamp",
        ...(programType === "points" ? { amount: parsedAmount } : { quantity }),
        ...(selectedLocation ? { locationId: selectedLocation.id } : {}),
        scannedAt: new Date().toISOString(),
      });
      if (result.ok) {
        setSaved({ waiting: result.waiting });
      } else {
        setError(result.reason === "queue_full" ? t("screen.full", { count: QUEUE_LIMIT }) : t("screen.saveFailed"));
      }
    } catch {
      setError(t("screen.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const styles = useMemo(
    () =>
      StyleSheet.create({
        screen: { flex: 1, width: "100%", maxWidth: 480, alignSelf: "center", backgroundColor: theme.background },
        header: { paddingHorizontal: 20, paddingTop: 10, flexDirection: "row", alignItems: "flex-start", gap: 8 },
        headerText: { flex: 1, gap: 6, minWidth: 0 },
        title: { ...tokens.title, color: theme.text },
        lead: { ...tokens.lead, color: theme.textSecondary },
        // Centred on the title's first line (29pt) instead of hanging below it.
        close: { width: 44, height: 44, alignItems: "center", justifyContent: "center", marginRight: -10, marginTop: -8 },
        // Scrolls only when it must: on a 375x667 phone the keypad leaves the
        // points variant too little room for a warning, which otherwise drew
        // over the lead above and the keypad below.
        middle: { flex: 1 },
        middleContent: {
          flexGrow: 1,
          paddingHorizontal: 20,
          paddingVertical: 12,
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
        },
        hero: { fontSize: 44, fontWeight: "800", color: theme.primaryOnSurface, letterSpacing: -0.8 },
        note: { fontSize: 14, color: theme.textSecondary, textAlign: "center", lineHeight: 20 },
        warning: { alignSelf: "stretch", borderRadius: 12, padding: 12, backgroundColor: UNLOCK_TINT },
        warningText: { fontSize: 14, fontWeight: "600", color: UNLOCK_AMBER, textAlign: "center", lineHeight: 20 },
        inlineError: { alignSelf: "stretch", backgroundColor: "#fef2f2", padding: 12, borderRadius: 8 },
        inlineErrorText: { color: "#dc2626", textAlign: "center" },
        actionBar: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 8, gap: 12 },
      }),
    [theme],
  );

  if (saved) return <OfflineSavedScreen waiting={saved.waiting} />;

  const accent = { background: theme.primary, foreground: theme.primaryText };
  const header = (
    <View style={styles.header}>
      <View style={styles.headerText}>
        <Text style={styles.title}>{t("screen.title")}</Text>
        <Text style={styles.lead}>{programType ? t("screen.lead") : t("screen.noProgramBody")}</Text>
      </View>
      <PressableScale
        style={[styles.close, lockedDim]}
        haptic="light"
        onPress={() => router.back()}
        disabled={saving}
        accessibilityRole="button"
        accessibilityLabel={tCommon("close")}
      >
        <XIcon size={22} color={theme.textSecondary} weight="bold" />
      </PressableScale>
    </View>
  );

  // Nothing cached yet: this phone has never loaded the shop's card design.
  if (!programType) {
    return (
      <SafeAreaView style={styles.screen}>
        {header}
        <View style={styles.middle} />
        <View style={styles.actionBar}>
          <BlockButton title={tCommon("goBack")} variant="primary" showArrow={false} accent={accent} onPress={() => router.back()} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      {header}

      <ScrollView
        style={styles.middle}
        contentContainerStyle={styles.middleContent}
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical={false}
      >
        {programType === "points" ? (
          <AmountDisplay amount={amount} currencySymbol={getCurrencySymbol()} pointsPreview={null} previewRow={false} />
        ) : (
          <Text style={styles.hero}>
            {tStamp(`quantity.pending_${selectPluralForm(i18n.language, quantity)}`, { count: quantity })}
          </Text>
        )}
        {selectedLocation ? <Text style={styles.note}>{tLocation("scanningAt", { name: selectedLocation.name })}</Text> : null}
        <Text style={styles.note}>{t("screen.rewards")}</Text>
        {duplicate ? (
          <Animated.View entering={SOFT_ENTER} style={styles.warning}>
            <Text style={styles.warningText}>{t("screen.duplicate")}</Text>
          </Animated.View>
        ) : null}
        {(error || missingLocation) && (
          <Animated.View entering={SOFT_ENTER} style={styles.inlineError}>
            <Text style={styles.inlineErrorText}>{error ?? tLocation("errors.locationRequired")}</Text>
          </Animated.View>
        )}
      </ScrollView>

      <View style={styles.actionBar}>
        {programType === "points" ? (
          <Keypad
            onKeyPress={(key) => setAmount((current) => applyKeypadInput(current, key, separator))}
            separator={separator}
            disabled={saving}
          />
        ) : (
          <StampStepper value={quantity} max={maxQuantity} onChange={setQuantity} disabled={saving} />
        )}
        <BlockButton
          title={t("screen.save")}
          variant="primary"
          accent={accent}
          loading={saving}
          disabled={!canSave}
          onPress={handleSave}
        />
      </View>
    </SafeAreaView>
  );
}
