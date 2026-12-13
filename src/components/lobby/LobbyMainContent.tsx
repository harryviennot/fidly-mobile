import { useMemo } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { CameraIcon, PauseCircleIcon, WarningCircleIcon } from "phosphor-react-native";
import { useTheme } from "@/contexts/theme-context";
import { QRCodeSkeleton } from "@/components/skeleton";
import { withOpacity } from "@/utils/colors";

interface LobbyMainContentProps {
  /** Enrollment QR (data URI or URL), or null when there is none. */
  qrSource: string | null;
  qrLoading: boolean;
  /** This membership is paused by the owner: scanning is disabled. */
  isPaused: boolean;
  /** Assigned to no location on a multi-location business. */
  isStranded: boolean;
  managerName: string | null;
  hasMultipleBusinesses: boolean;
  onStartScanning: () => void;
  onSwitchBusiness: () => void;
}

/** The lobby body: the signup QR, the tour link and the way into the camera. */
export function LobbyMainContent({
  qrSource,
  qrLoading,
  isPaused,
  isStranded,
  managerName,
  hasMultipleBusinesses,
  onStartScanning,
  onSwitchBusiness,
}: LobbyMainContentProps) {
  const router = useRouter();
  const { t } = useTranslation("lobby");
  const { t: tLocation } = useTranslation("location");
  const { t: tOnboarding } = useTranslation("onboarding");
  const { theme } = useTheme();

  const dynamicStyles = useMemo(
    () =>
      StyleSheet.create({
        content: {
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          padding: 24,
          // backgroundColor: "#f0efe9",
          backgroundColor: theme.background,
        },
        qrSection: {
          alignItems: "center",
          marginBottom: 32,
        },
        qrContainer: {
          backgroundColor: "#fff",
          padding: 16,
          borderRadius: 16,
          shadowColor: theme.text,
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.08,
          shadowRadius: 12,
          elevation: 4,
        },
        qrPlaceholder: {
          width: 200,
          height: 200,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: "#fff",
        },
        qrCode: {
          width: 200,
          height: 200,
        },
        qrLabel: {
          marginTop: 16,
          fontSize: 14,
          color: theme.textSecondary,
          textAlign: "center",
        },
        divider: {
          width: 60,
          height: 2,
          backgroundColor: withOpacity(theme.primary, 0.3),
          borderRadius: 1,
          marginVertical: 24,
        },
        scanButton: {
          flexDirection: "row",
          alignItems: "center",
          backgroundColor: theme.primary,
          paddingHorizontal: 32,
          paddingVertical: 16,
          borderRadius: 9999,
          gap: 10,
          shadowColor: theme.primary,
          shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.3,
          shadowRadius: 8,
          elevation: 4,
        },
        scanButtonText: {
          color: theme.primaryText,
          fontSize: 18,
          fontWeight: "600",
        },
      }),
    [theme]
  );

  return (
    <View style={dynamicStyles.content}>
      {/* Signup QR Code */}
      <View style={dynamicStyles.qrSection}>
        <View style={dynamicStyles.qrContainer}>
          {qrLoading ? (
            <QRCodeSkeleton />
          ) : qrSource ? (
            <Image
              source={qrSource}
              style={dynamicStyles.qrCode}
              contentFit="contain"
            />
          ) : (
            <View style={dynamicStyles.qrPlaceholder}>
              <Text style={{ color: theme.textSecondary }}>
                {t("qrUnavailable")}
              </Text>
            </View>
          )}
        </View>
        <Text style={dynamicStyles.qrLabel}>
          {t("qrLabel")}
        </Text>

        {/* The tour is one-shot per shop, so keep a way back to it. */}
        <TouchableOpacity
          style={styles.replayButton}
          onPress={() => router.push("/onboarding")}
          hitSlop={8}
        >
          <Text style={[styles.replayText, { color: theme.textSecondary }]}>
            {tOnboarding("replay")}
          </Text>
        </TouchableOpacity>
      </View>

      <View style={dynamicStyles.divider} />

      {/* Paused Banner */}
      {isPaused && (
        <View style={styles.pausedBanner}>
          <PauseCircleIcon size={22} color="#D97706" weight="fill" />
          <View style={styles.pausedTextContainer}>
            <Text style={styles.pausedTitle}>{t("paused.banner")}</Text>
            <Text style={styles.pausedDescription}>{t("paused.description")}</Text>
          </View>
        </View>
      )}

      {/* Stranded scanner: assigned to no location on a multi-location
          business. Cannot scan until the owner assigns one. */}
      {isStranded ? (
        <View style={styles.strandedCard}>
          <WarningCircleIcon size={28} color="#D97706" weight="fill" />
          <Text style={styles.strandedTitle}>{tLocation("noneAssigned.title")}</Text>
          <Text style={styles.strandedBody}>
            {/* Name the person when the server knows who they are: at a
                multi-site shop "ask the business owner" leaves a new hire
                guessing which of the people around them that is. */}
            {managerName
              ? tLocation("noneAssigned.bodyNamed", { manager: managerName })
              : tLocation("noneAssigned.body")}
          </Text>
        </View>
      ) : (
        /* Scan Button */
        <TouchableOpacity
          style={[dynamicStyles.scanButton, isPaused && styles.scanButtonDisabled]}
          onPress={isPaused ? undefined : onStartScanning}
          activeOpacity={isPaused ? 1 : 0.8}
        >
          <CameraIcon size={24} color={isPaused ? "#999" : theme.primaryText} weight="bold" />
          <Text style={[dynamicStyles.scanButtonText, isPaused && styles.scanButtonTextDisabled]}>
            {t("startScanning")}
          </Text>
        </TouchableOpacity>
      )}

      {/* Switch business hint when paused */}
      {isPaused && hasMultipleBusinesses && (
        <TouchableOpacity style={styles.switchHint} onPress={onSwitchBusiness}>
          <Text style={styles.switchHintText}>{t("paused.switchBusiness")}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  replayButton: {
    marginTop: 10,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  replayText: {
    fontSize: 13,
    fontWeight: "500",
    textDecorationLine: "underline",
  },
  strandedCard: {
    backgroundColor: "#FEF3C7",
    borderRadius: 12,
    padding: 20,
    width: "100%",
    alignItems: "center",
    gap: 8,
  },
  strandedTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#92400E",
    textAlign: "center",
  },
  strandedBody: {
    fontSize: 14,
    color: "#A16207",
    textAlign: "center",
    lineHeight: 20,
  },
  pausedBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: "#FEF3C7",
    borderRadius: 12,
    padding: 14,
    gap: 10,
    marginBottom: 20,
    width: "100%",
  },
  pausedTextContainer: {
    flex: 1,
  },
  pausedTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: "#92400E",
    marginBottom: 2,
  },
  pausedDescription: {
    fontSize: 13,
    color: "#A16207",
    lineHeight: 18,
  },
  scanButtonDisabled: {
    backgroundColor: "#E5E5E5",
    shadowOpacity: 0,
    elevation: 0,
  },
  scanButtonTextDisabled: {
    color: "#999",
  },
  switchHint: {
    marginTop: 16,
    paddingVertical: 10,
    paddingHorizontal: 20,
  },
  switchHintText: {
    fontSize: 14,
    fontWeight: "500",
    color: "#6B7280",
    textDecorationLine: "underline",
  },
});
