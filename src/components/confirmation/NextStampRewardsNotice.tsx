import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { useTranslation } from "react-i18next";
import { BookmarkSimple, Gift } from "phosphor-react-native";
import { useTheme } from "@/contexts/theme-context";
import { useLockedDim } from "@/hooks/use-locked-dim";
import { blendColors } from "@/utils/colors";
import type { NextStampRewardsView } from "@/utils/rewards/nextStampRewards";
import { PressableScale } from "@/components/PressableScale";
import { SOFT_ENTER } from "./animations";
import { UNLOCK_AMBER, UNLOCK_TINT } from "./palette";

interface NextStampRewardsNoticeProps {
  view: NextStampRewardsView;
  /** "Save it for next time": the stamp banks the rewards instead of applying them. */
  onSave: () => void;
  onUndo: () => void;
  /** Locks the choice while a request is in flight or waiting to be retried. */
  disabled?: boolean;
}

/**
 * The rewards the next stamp comes with, read before the customer is charged.
 * Amber while they are on offer (they change the bill), calm once the employee
 * saved them for the next visit (nothing changes now).
 */
export function NextStampRewardsNotice({ view, onSave, onUndo, disabled = false }: NextStampRewardsNoticeProps) {
  const { t } = useTranslation("stamp");
  const { theme } = useTheme();
  const dim = useLockedDim(disabled);
  const saved = view.kind === "kept";

  const styles = useMemo(
    () =>
      StyleSheet.create({
        box: {
          alignSelf: "stretch",
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 12,
          paddingVertical: 12,
          paddingHorizontal: 14,
          borderRadius: 12,
          borderWidth: 1,
          backgroundColor: saved ? blendColors(theme.text, theme.background, 0.94) : UNLOCK_TINT,
          borderColor: saved ? blendColors(theme.text, theme.background, 0.84) : "rgba(245, 158, 11, 0.45)",
        },
        icon: { paddingTop: 1 },
        body: { flex: 1, gap: 2 },
        lead: { fontSize: 15, fontWeight: "700", lineHeight: 20, color: theme.text },
        name: { fontSize: 18, fontWeight: "800", lineHeight: 23, color: theme.text },
        link: { alignSelf: "flex-start", marginTop: 4 },
        linkText: {
          fontSize: 15,
          fontWeight: "700",
          lineHeight: 20,
          color: theme.text,
          textDecorationLine: "underline",
        },
      }),
    [theme, saved]
  );

  if (view.kind === "none") return null;

  const many = view.names.length > 1;
  const lead = saved ? (many ? "nextRewards.savedMany" : "nextRewards.saved") : "nextRewards.lead";
  const action = saved ? "nextRewards.undo" : many ? "nextRewards.saveMany" : "nextRewards.save";

  return (
    <Animated.View entering={SOFT_ENTER} style={styles.box}>
      <View style={styles.icon}>
        {saved ? (
          <BookmarkSimple size={20} color={theme.textSecondary} weight="fill" />
        ) : (
          <Gift size={20} color={UNLOCK_AMBER} weight="fill" />
        )}
      </View>
      <View style={styles.body}>
        <Text style={styles.lead}>{t(lead)}</Text>
        {view.names.map((name, i) => (
          <Text key={`${i}-${name}`} style={styles.name}>
            {name}
          </Text>
        ))}
        {/* A text link visually, but the tap area is the 44pt a hand at the counter needs. */}
        <Animated.View style={dim}>
          <PressableScale
            style={styles.link}
            hitSlop={{ top: 14, bottom: 14, left: 12, right: 24 }}
            onPress={saved ? onUndo : onSave}
            disabled={disabled}
            accessibilityRole="button"
          >
            <Text style={styles.linkText}>{t(action)}</Text>
          </PressableScale>
        </Animated.View>
      </View>
    </Animated.View>
  );
}
