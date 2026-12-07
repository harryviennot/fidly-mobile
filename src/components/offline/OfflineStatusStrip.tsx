import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet } from "react-native";
import Animated, {
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useTranslation } from "react-i18next";
import {
  CaretRightIcon,
  CheckCircleIcon,
  ClockIcon,
  CloudArrowUpIcon,
  WarningCircleIcon,
  WifiSlashIcon,
} from "phosphor-react-native";
import * as Haptics from "expo-haptics";
import { DURATION, EASE_OUT } from "@/constants/motion";
import { UNLOCK_AMBER, UNLOCK_TINT, SUCCESS_GREEN } from "@/components/confirmation/palette";
import { useBusiness } from "@/contexts/business-context";
import { useOfflineQueue } from "@/contexts/offline-queue-context";
import { useTheme } from "@/contexts/theme-context";
import { useConnectivity } from "@/hooks/useConnectivity";
import { offlineAllowed } from "@/lib/offline/offline-setting";
import { stripCanOpen, stripState, type StripState } from "@/lib/offline/queue/strip-state";
import { withOpacity } from "@/utils/colors";
import { selectPluralForm } from "@/utils/plural";
import { PendingScansSheet } from "./PendingScansSheet";

const ROW_HEIGHT = 44;

/**
 * One 44pt row under the business banner: offline, scans waiting, sending (the
 * count ticks down over a progress fill), scans not added, or "N sent" with a
 * check for two seconds before the row folds away. Tapping it lists the scans.
 */
export function OfflineStatusStrip() {
  const { t, i18n } = useTranslation("offline");
  const { theme } = useTheme();
  const { isOnline } = useConnectivity();
  const queue = useOfflineQueue();
  const { currentBusiness } = useBusiness();
  const canSave = offlineAllowed(currentBusiness);
  const [sheetOpen, setSheetOpen] = useState(false);

  const state = useMemo(
    () =>
      stripState({
        online: isOnline,
        waiting: queue.waitingCount,
        notAdded: queue.notAdded.length,
        progress: queue.progress,
        sentFlash: queue.sentFlash,
        canSave,
      }),
    [isOnline, queue.waitingCount, queue.notAdded.length, queue.progress, queue.sentFlash, canSave],
  );

  // The row keeps its last content while it folds away.
  const [shown, setShown] = useState<StripState>(state);
  useEffect(() => {
    if (state.kind !== "hidden") setShown(state);
  }, [state]);

  const visible = state.kind !== "hidden";
  // Offline with nothing saved, or the sent count after the queue emptied: nothing to list.
  const canOpen = stripCanOpen({ waiting: queue.waitingCount, notAdded: queue.notAdded.length });
  const nothingToList = !canOpen;
  // An open sheet closes as soon as its list is empty, however it got open.
  useEffect(() => {
    if (nothingToList && sheetOpen) setSheetOpen(false);
  }, [nothingToList, sheetOpen]);
  const height = useSharedValue(visible ? ROW_HEIGHT : 0);
  useEffect(() => {
    height.value = withTiming(visible ? ROW_HEIGHT : 0, { duration: DURATION.enter, easing: EASE_OUT });
  }, [visible, height]);
  const heightStyle = useAnimatedStyle(() => ({ height: height.value }));

  const fill = state.kind === "sending" ? state.fill : 0;
  const fillWidth = useSharedValue(fill);
  useEffect(() => {
    fillWidth.value = withTiming(fill, { duration: DURATION.enter, easing: EASE_OUT });
  }, [fill, fillWidth]);
  const fillStyle = useAnimatedStyle(() => ({ width: `${fillWidth.value * 100}%` }));

  useEffect(() => {
    if (state.kind === "sent") Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  }, [state.kind]);

  const warning = shown.kind === "not_added";
  const iconColor = warning ? UNLOCK_AMBER : shown.kind === "sent" ? SUCCESS_GREEN : theme.text;

  const styles = useMemo(
    () =>
      StyleSheet.create({
        clip: { overflow: "hidden", backgroundColor: theme.surface },
        row: {
          height: ROW_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 16,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.border,
        },
        // The tint and the amber icon carry the warning; the label stays in
        // `theme.text`, since amber on its own tint is about 2.7:1.
        warning: { backgroundColor: UNLOCK_TINT },
        fill: { position: "absolute", left: 0, top: 0, bottom: 0, backgroundColor: withOpacity(theme.primary, 0.18) },
        text: { flex: 1, fontSize: 14, fontWeight: "600", color: theme.text },
      }),
    [theme],
  );

  const plural = (count: number) => selectPluralForm(i18n.language, count);
  const label = (s: StripState): string => {
    switch (s.kind) {
      case "offline":
        return s.waiting > 0
          ? t(`strip.offlineWaiting_${plural(s.waiting)}`, { count: s.waiting })
          : t("strip.offline");
      case "waiting":
        return t(`strip.waiting_${plural(s.waiting)}`, { count: s.waiting });
      case "sending":
        return t(`strip.sending_${plural(s.remaining)}`, { count: s.remaining });
      case "not_added":
        return t(`strip.notAdded_${plural(s.notAdded)}`, { count: s.notAdded });
      case "sent":
        return t(`strip.sent_${plural(s.count)}`, { count: s.count });
      default:
        return "";
    }
  };

  const Icon =
    shown.kind === "offline"
      ? WifiSlashIcon
      : shown.kind === "sending"
        ? CloudArrowUpIcon
        : shown.kind === "not_added"
          ? WarningCircleIcon
          : shown.kind === "sent"
            ? CheckCircleIcon
            : ClockIcon;

  return (
    <>
      <Animated.View style={[styles.clip, heightStyle]} pointerEvents={visible ? "auto" : "none"}>
        <Pressable
          style={[styles.row, warning && styles.warning]}
          onPress={() => setSheetOpen(true)}
          disabled={!canOpen}
          accessibilityRole={canOpen ? "button" : "text"}
          accessibilityLabel={label(shown)}
          accessibilityHint={canOpen ? t("strip.open") : undefined}
          accessibilityElementsHidden={!visible}
          importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
        >
          {shown.kind === "sending" ? <Animated.View style={[styles.fill, fillStyle]} /> : null}
          <Icon size={20} color={iconColor} weight={shown.kind === "sent" ? "fill" : "bold"} />
          <Animated.Text
            key={label(shown)}
            entering={FadeIn.duration(DURATION.swap).easing(EASE_OUT)}
            style={styles.text}
            numberOfLines={1}
          >
            {label(shown)}
          </Animated.Text>
          {canOpen && <CaretRightIcon size={16} color={theme.textSecondary} weight="bold" />}
        </Pressable>
      </Animated.View>
      <PendingScansSheet visible={sheetOpen && !nothingToList} onClose={() => setSheetOpen(false)} />
    </>
  );
}
