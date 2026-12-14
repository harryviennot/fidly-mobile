import { StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { useTranslation } from "react-i18next";
import { Gift } from "phosphor-react-native";
import type { AppliedRewardsView } from "@/utils/rewards/appliedRewards";
import { BODY_ENTER } from "./animations";
import { UNLOCK_AMBER } from "./palette";

interface AppliedRewardsBannerProps {
  view: AppliedRewardsView;
}

/**
 * "Give it now": the server already redeemed these rewards during the scan, so
 * the employee hands them over at the counter and must not redeem them again.
 * A solid slab in the reward colour, the loudest thing on the success screen.
 */
export function AppliedRewardsBanner({ view }: AppliedRewardsBannerProps) {
  const { t } = useTranslation("stamp");
  if (view.kind === "none") return null;

  const names = view.kind === "one" ? [view.name] : view.names;

  return (
    <Animated.View
      entering={BODY_ENTER}
      style={styles.banner}
      accessible
      accessibilityRole="alert"
    >
      <Gift size={32} color="#fff" weight="fill" />
      <View style={styles.text}>
        {view.kind === "one" ? (
          <Text style={styles.title}>{t("applied.title", { name: view.name })}</Text>
        ) : (
          <>
            <Text style={styles.title}>{t("applied.titleMany")}</Text>
            {names.map((name, i) => (
              <Text key={`${i}-${name}`} style={styles.name}>
                {name}
              </Text>
            ))}
          </>
        )}
        <Text style={styles.note}>
          {t(view.kind === "one" ? "applied.note" : "applied.noteMany")}
        </Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  banner: {
    width: "100%",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 14,
    marginTop: 16,
    paddingVertical: 16,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: UNLOCK_AMBER,
  },
  // Takes the slack so a long reward name wraps beside the icon, not under it.
  text: { flex: 1, gap: 4 },
  title: { fontSize: 22, fontWeight: "800", lineHeight: 27, color: "#fff" },
  name: { fontSize: 19, fontWeight: "700", lineHeight: 24, color: "#fff" },
  note: { marginTop: 2, fontSize: 15, fontWeight: "600", lineHeight: 20, color: "#fff" },
});
