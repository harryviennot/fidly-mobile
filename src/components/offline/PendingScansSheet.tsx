import { useMemo } from "react";
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { BottomSheet } from "@/components/BottomSheet";
import { PressableScale } from "@/components/PressableScale";
import { UNLOCK_AMBER } from "@/components/confirmation/palette";
import { radius, spacing, type } from "@/components/auth-ui/tokens";
import { useOfflineQueue } from "@/contexts/offline-queue-context";
import { useTheme } from "@/contexts/theme-context";
import type { QueuedScan } from "@/lib/offline/queue/types";
import { formatMoneyForDevice } from "@/utils/money/money";
import { selectPluralForm } from "@/utils/plural";

interface PendingScansSheetProps {
  visible: boolean;
  onClose: () => void;
}

/** When the scan happened: the time today, the day and time before that. */
function formatScanTime(iso: string, language: string): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" });
  if (at.toDateString() === new Date().toDateString()) return time;
  return `${at.toLocaleDateString(language, { day: "numeric", month: "short" })}, ${time}`;
}

/** The scans saved on this phone: waiting ones, and the ones that were not added, which can be removed. */
export function PendingScansSheet({ visible, onClose }: PendingScansSheetProps) {
  const { t, i18n } = useTranslation("offline");
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { waiting, notAdded, remove } = useOfflineQueue();

  const styles = useMemo(
    () =>
      StyleSheet.create({
        sheet: {
          backgroundColor: theme.surface,
          borderTopLeftRadius: radius.sheet,
          borderTopRightRadius: radius.sheet,
          maxHeight: height * 0.8,
          paddingBottom: insets.bottom + spacing.lg,
        },
        title: { ...type.title, color: theme.text, paddingHorizontal: spacing.xl, paddingBottom: spacing.md },
        content: { paddingHorizontal: spacing.xl, paddingBottom: spacing.md },
        heading: { ...type.label, color: theme.textSecondary, marginTop: spacing.md, marginBottom: spacing.xs },
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: spacing.md,
          minHeight: 56,
          paddingVertical: spacing.sm,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.border,
        },
        rowText: { flex: 1, minWidth: 0, gap: 2 },
        what: { fontSize: 16, fontWeight: "700", color: theme.text },
        when: { fontSize: 13, color: theme.textSecondary },
        why: { fontSize: 13, color: theme.textSecondary },
        whyWarning: { fontSize: 13, fontWeight: "600", color: UNLOCK_AMBER },
        remove: {
          minHeight: 44,
          minWidth: 44,
          paddingHorizontal: spacing.md,
          alignItems: "center",
          justifyContent: "center",
        },
        removeText: { ...type.link, color: theme.text, textDecorationLine: "underline" },
      }),
    [theme, height, insets.bottom],
  );

  const what = (scan: QueuedScan) =>
    scan.action === "points"
      ? t("row.amount", { amount: formatMoneyForDevice(scan.amount ?? 0) })
      : t(`row.stamps_${selectPluralForm(i18n.language, scan.quantity ?? 1)}`, { count: scan.quantity ?? 1 });

  const renderRow = (scan: QueuedScan) => {
    const refused = scan.status === "not_added";
    const whatText = what(scan);
    const whenText = formatScanTime(scan.scannedAt, i18n.language);
    const why = refused ? (scan.reason ? t(`reason.${scan.reason}`) : null) : scan.note ? t(`note.${scan.note}`) : null;
    return (
      <View key={scan.clientKey} style={styles.row}>
        <View style={styles.rowText}>
          <Text style={styles.what}>{whatText}</Text>
          <Text style={styles.when}>{whenText}</Text>
          {why ? <Text style={refused ? styles.whyWarning : styles.why}>{why}</Text> : null}
        </View>
        {refused ? (
          <PressableScale
            style={styles.remove}
            haptic="light"
            onPress={() => void remove(scan.clientKey)}
            accessibilityRole="button"
            accessibilityLabel={t("sheet.removeLabel", { what: whatText, when: whenText })}
          >
            <Text style={styles.removeText}>{t("sheet.remove")}</Text>
          </PressableScale>
        ) : null}
      </View>
    );
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} sheetStyle={styles.sheet} handleColor={theme.border}>
      <Text style={styles.title}>{t("sheet.title")}</Text>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {notAdded.length > 0 && (
          <>
            <Text style={styles.heading}>{t("sheet.notAdded")}</Text>
            {notAdded.map(renderRow)}
          </>
        )}
        {waiting.length > 0 && (
          <>
            <Text style={styles.heading}>{t("sheet.waiting")}</Text>
            {waiting.map(renderRow)}
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
}
