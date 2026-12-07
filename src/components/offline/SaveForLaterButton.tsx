import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useTheme } from "@/contexts/theme-context";
import { PressableScale } from "@/components/PressableScale";
import { useLockedDim } from "@/hooks/use-locked-dim";
import type { OfflineSave } from "./useOfflineSave";

/**
 * "Save for later" under a scan error: the request was sent, nothing answered,
 * and the check failed too. Saving it keeps the same key, so a scan that did
 * land is answered as already counted when the phone sends it.
 */
export function SaveForLaterButton({ offline }: { offline: OfflineSave }) {
  const { t } = useTranslation("offline");
  const { theme } = useTheme();
  // Locked while the save runs, and dimmed to say so, like every locked control on these screens.
  const lockedDim = useLockedDim(offline.saving);

  return (
    <View style={styles.wrap}>
      <PressableScale
        style={[styles.button, { borderColor: theme.border }, lockedDim]}
        haptic="light"
        onPress={offline.saveOffered}
        disabled={offline.saving}
        accessibilityRole="button"
      >
        <Text style={[styles.text, { color: theme.text }]}>{t("saveForLater")}</Text>
      </PressableScale>
      {offline.offerError ? <Text style={styles.error}>{offline.offerError}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignSelf: "stretch", gap: 8, marginTop: 4 },
  button: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  text: { fontSize: 16, fontWeight: "700" },
  error: { color: "#dc2626", textAlign: "center", fontSize: 14 },
});
