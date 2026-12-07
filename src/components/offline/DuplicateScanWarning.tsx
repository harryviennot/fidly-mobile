import { StyleSheet, Text } from "react-native";
import Animated from "react-native-reanimated";
import { useTranslation } from "react-i18next";
import { SOFT_ENTER } from "@/components/confirmation/animations";
import { UNLOCK_TINT } from "@/components/confirmation/palette";
import { useTheme } from "@/contexts/theme-context";

/**
 * This card already has a scan waiting on this phone. Shown on the offline
 * screen and, for a card scanned online, on the confirmation screen, so a scan
 * saved for later is not credited twice by a rescan.
 */
export function DuplicateScanWarning() {
  const { t } = useTranslation("offline");
  const { theme } = useTheme();

  return (
    <Animated.View entering={SOFT_ENTER} style={styles.box}>
      <Text style={[styles.text, { color: theme.text }]}>{t("screen.duplicate")}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: { alignSelf: "stretch", borderRadius: 12, padding: 12, backgroundColor: UNLOCK_TINT },
  text: { fontSize: 14, fontWeight: "600", textAlign: "center", lineHeight: 20 },
});
