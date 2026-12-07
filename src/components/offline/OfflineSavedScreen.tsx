import { useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { CheckIcon } from "phosphor-react-native";
import * as Haptics from "expo-haptics";
import { useTheme } from "@/contexts/theme-context";
import { BlockButton } from "@/components/auth-ui/BlockButton";
import { ConfirmationScaffold } from "@/components/confirmation/ConfirmationScaffold";
import { ACTION_ENTER, BODY_ENTER, ICON_ENTER, SOFT_ENTER } from "@/components/confirmation/animations";
import { SUCCESS_GREEN, SUCCESS_TINT } from "@/components/confirmation/palette";
import { shouldOfferReminders } from "@/lib/offline/reminders/reminder-plan";
import { getReminderPermission, requestReminderPermission } from "@/lib/offline/reminders/reminders";
import { selectPluralForm } from "@/utils/plural";

/**
 * The scan is safe on this phone. Same shape as the online success: a check,
 * what happened, and one block back to the camera for the next customer.
 *
 * Until the employee has answered the system's notification question once, a
 * line and a quiet text action offer reminders for scans that stay waiting.
 * The question itself is asked only when they tap it.
 */
export function OfflineSavedScreen({ waiting }: { waiting: number }) {
  const { t, i18n } = useTranslation("offline");
  const { t: tStamp } = useTranslation("stamp");
  const { theme } = useTheme();

  useEffect(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  }, []);

  const [offer, setOffer] = useState(false);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    let active = true;
    getReminderPermission()
      .then((permission) => active && setOffer(shouldOfferReminders(permission)))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  function turnOnReminders() {
    if (asking) return;
    setAsking(true);
    requestReminderPermission()
      .then(() => setOffer(false))
      .catch(() => {})
      .finally(() => setAsking(false));
  }

  const styles = useMemo(
    () =>
      StyleSheet.create({
        root: { flex: 1, width: "100%", alignItems: "center" },
        hero: { flex: 1, width: "100%", alignItems: "center", justifyContent: "center", gap: 8 },
        icon: {
          width: 72,
          height: 72,
          borderRadius: 36,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: SUCCESS_TINT,
          marginBottom: 16,
        },
        title: { fontSize: 24, fontWeight: "700", color: theme.text, textAlign: "center" },
        waiting: { fontSize: 16, color: theme.textSecondary, textAlign: "center", lineHeight: 24 },
        offer: { marginTop: 20, alignItems: "center", gap: 2, paddingHorizontal: 12 },
        offerLine: { fontSize: 14, color: theme.textSecondary, textAlign: "center", lineHeight: 20 },
        actions: { width: "100%" },
      }),
    [theme],
  );

  return (
    <ConfirmationScaffold>
      <View style={styles.root}>
        <View style={styles.hero}>
          <Animated.View entering={ICON_ENTER} style={styles.icon}>
            <CheckIcon size={36} color={SUCCESS_GREEN} weight="bold" />
          </Animated.View>
          <Animated.View entering={BODY_ENTER} style={{ gap: 8 }}>
            <Text style={styles.title}>{t("saved.title")}</Text>
            <Text style={styles.waiting}>
              {t(`saved.waiting_${selectPluralForm(i18n.language, waiting)}`, { count: waiting })}
            </Text>
          </Animated.View>
          {offer && (
            <Animated.View entering={SOFT_ENTER} style={styles.offer}>
              <Text style={styles.offerLine}>{t("saved.remindersLine")}</Text>
              <BlockButton
                title={t("saved.remindersAction")}
                variant="quiet"
                onPress={turnOnReminders}
                disabled={asking}
                style={{ alignSelf: "center" }}
              />
            </Animated.View>
          )}
        </View>
        <Animated.View entering={ACTION_ENTER} style={styles.actions}>
          <BlockButton
            title={tStamp("scanNext")}
            variant="primary"
            accent={{ background: theme.primary, foreground: theme.primaryText }}
            onPress={() => router.back()}
          />
        </Animated.View>
      </View>
    </ConfirmationScaffold>
  );
}
