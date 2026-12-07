import { StyleSheet, Text } from "react-native";
import { useTranslation } from "react-i18next";
import { useTheme } from "@/contexts/theme-context";

/** The line under reward controls that cannot be used without a connection. */
export function RewardsNeedConnectionNote() {
  const { t } = useTranslation("offline");
  const { theme } = useTheme();

  return <Text style={[styles.note, { color: theme.textSecondary }]}>{t("screen.rewards")}</Text>;
}

const styles = StyleSheet.create({
  note: { fontSize: 14, textAlign: "center", lineHeight: 20, marginTop: 6 },
});
