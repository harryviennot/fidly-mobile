import { useCallback, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useBusiness } from "@/contexts/business-context";
import { useTheme } from "@/contexts/theme-context";
import { useSignOut } from "@/hooks/use-sign-out";
import { useAlert } from "@/contexts/alert-context";
import { useLocation } from "@/contexts/location-context";
import { SignOutIcon, MapPinIcon } from "phosphor-react-native";
import { withOpacity } from "@/utils/colors";
import { BusinessChip } from "@/components/BusinessChip";
import { LanguagePicker } from "@/components/LanguagePicker";
import { LocationPicker } from "@/components/LocationPicker";
import { ProximitySheet } from "@/components/ProximitySheet";
import { JoinBusinessSheet } from "@/components/join/JoinBusinessSheet";
import { BillingPausedScreen } from "@/components/billing/BillingPausedScreen";
import { OfflineStatusStrip } from "@/components/offline/OfflineStatusStrip";
import { useOfflineQueue } from "@/contexts/offline-queue-context";
import { LobbyMainContent } from "@/components/lobby/LobbyMainContent";
import { getLocationQR } from "@/api/locations";
import { maybeRequestReviewOnLobby } from "@/lib/app-rating";
import { hasSeenOnboarding } from "@/lib/onboarding-store";
import { shouldAutoShowOnboarding, type ProgramType } from "@/lib/scanner-onboarding";
import { shouldShowBillingPaused } from "@/lib/billing/paused";

// Whether we've shown the location explainer this app session. Deliberately
// in-memory (not persisted): if the user dismisses with "Not now" we don't nag
// them again this session, but they'll be asked once more next app launch. Once
// they grant or OS-deny, the permission status itself takes over and we stop
// asking. Resets on reload.
let explainerAskedThisSession = false;

export default function LobbyScreen() {
  const router = useRouter();
  const { t: tCommon } = useTranslation("common");
  const { t: tLocation } = useTranslation("location");
  const { currentBusiness, currentMembership, memberships } = useBusiness();
  const { theme, design, signupQR, qrLoading } = useTheme();
  const signOutToWelcome = useSignOut();
  const { waitingCount } = useOfflineQueue();
  const { alert } = useAlert();
  const {
    scannableLocations,
    requiresLocation,
    selectedLocation,
    isStranded,
    managerName,
    selectLocation,
    proximitySuggestion,
    dismissSuggestion,
    getPermissionStatus,
    requestLocationAndCheck,
  } = useLocation();

  const [locationQR, setLocationQR] = useState<string | null>(null);
  const [locationQRLoading, setLocationQRLoading] = useState(false);
  const [joinSheetOpen, setJoinSheetOpen] = useState(false);

  const hasMultipleBusinesses = memberships.length > 1;
  const isPaused = currentMembership?.is_paused ?? false;
  // Trial ended without a card: the whole lobby gives way to the blocked screen.
  const billingPaused = shouldShowBillingPaused(currentBusiness);
  const showLocationPicker = !billingPaused && requiresLocation && scannableLocations.length > 1;
  const showLocationLabel =
    !billingPaused && requiresLocation && scannableLocations.length === 1 && !!selectedLocation;

  // When a location is selected (Pro multi-location), show that location's
  // enrollment QR instead of the business-wide one — never the "main" QR. With
  // no locations selected (non-Pro or pre-setup) we fall back to the signup QR.
  const useLocationQR = !!selectedLocation;
  const activeQRLoading = useLocationQR ? locationQRLoading : qrLoading;
  const activeQRSource = useLocationQR ? locationQR : signupQR?.qr_code ?? null;

  const handleStartScanning = () => {
    router.push("/scan");
  };

  // First visit to this shop: run the short tour before anything else. Gated on
  // knowing the program type, because the tour describes a stamp stepper or a
  // points keypad and guessing wrong is worse than showing it a visit later.
  const programType = (design?.card_type as ProgramType | undefined) ?? null;
  useEffect(() => {
    if (!currentBusiness?.id || !programType || billingPaused) return;
    let active = true;

    (async () => {
      const seen = await hasSeenOnboarding(currentBusiness.id, programType);
      if (!active) return;
      if (shouldAutoShowOnboarding({ seen, programType, businessId: currentBusiness.id })) {
        router.replace("/onboarding");
      }
    })();

    return () => {
      active = false;
    };
  }, [currentBusiness?.id, programType, billingPaused, router]);

  // Ask for an app rating once the employee is back on the lobby, calm and done
  // scanning — never mid-flow. No-op unless a scan armed it (and only once ever).
  useFocusEffect(
    useCallback(() => {
      void maybeRequestReviewOnLobby();
    }, [])
  );

  // GPS proximity check on lobby load. Only meaningful when the user has 2+
  // locations they can switch between (Pro multi-location) — `showLocationPicker`
  // already encodes "Pro tier AND >1 accessible location", so we never prompt a
  // single-location or non-Pro user. The explainer precedes the OS prompt; an
  // already-granted permission runs silently. GPS is assistive only and never
  // blocks scanning, so failures are swallowed upstream.
  const businessId = currentBusiness?.id;
  useEffect(() => {
    if (!businessId || !showLocationPicker) return;
    let active = true;

    (async () => {
      const status = await getPermissionStatus();
      if (!active) return;
      if (status === "granted") {
        requestLocationAndCheck();
        return;
      }
      if (status === "undetermined" && !explainerAskedThisSession) {
        explainerAskedThisSession = true;
        alert(
          tLocation("permission.title"),
          tLocation("permission.body"),
          [
            { text: tLocation("permission.notNow"), style: "cancel" },
            {
              text: tLocation("permission.enable"),
              onPress: () => requestLocationAndCheck(),
            },
          ]
        );
      }
    })();

    return () => {
      active = false;
    };
  }, [
    businessId,
    showLocationPicker,
    getPermissionStatus,
    requestLocationAndCheck,
    alert,
    tLocation,
  ]);

  // Fetch the selected location's enrollment QR.
  const selectedLocationId = selectedLocation?.id;
  useEffect(() => {
    if (!businessId || !selectedLocationId) {
      setLocationQR(null);
      return;
    }
    let active = true;
    setLocationQRLoading(true);
    getLocationQR(businessId, selectedLocationId)
      .then((res) => {
        if (!active) return;
        setLocationQR(
          res.qr_png_base64 ? `data:image/png;base64,${res.qr_png_base64}` : null
        );
      })
      .catch(() => {
        if (active) setLocationQR(null);
      })
      .finally(() => {
        if (active) setLocationQRLoading(false);
      });
    return () => {
      active = false;
    };
  }, [businessId, selectedLocationId]);

  const handleSwitchBusiness = () => {
    router.dismissTo("/businesses");
  };

  const handleSignOut = () => {
    // Scans waiting on the phone get their own question; asking twice is noise.
    if (waitingCount > 0) {
      signOutToWelcome();
      return;
    }
    alert(
      tCommon("signOutConfirmTitle"),
      tCommon("signOutConfirmMessage"),
      [
        { text: tCommon("signOutConfirmNo"), style: "cancel" },
        { text: tCommon("signOutConfirmYes"), style: "destructive", onPress: signOutToWelcome },
      ]
    );
  };

  // Redirect to the picker if no business is selected. Not for someone with no
  // team at all: the picker has nothing to pick, and the protected layout is
  // already sending them to the code screen. Racing it would land them on an
  // empty list instead.
  useEffect(() => {
    if (!currentBusiness && memberships.length > 0) {
      router.replace("/businesses");
    }
  }, [currentBusiness, memberships.length, router]);

  // Memoize dynamic styles based on theme
  const dynamicStyles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          flex: 1,
          // backgroundColor: "#faf9f6",
          backgroundColor: theme.primary,
        },
        loadingContainer: {
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: theme.background,
        },
        banner: {
          flexDirection: "row",
          alignItems: "center",
          backgroundColor: theme.primary,
          padding: 16,
          gap: 12,
        },
        businessName: {
          fontSize: 17,
          fontWeight: "600",
          color: theme.primaryText,
        },
        roleText: {
          fontSize: 14,
          color: theme.primaryText,
        },
        pausedContent: {
          flex: 1,
          backgroundColor: theme.background,
        },
      }),
    [theme]
  );

  if (!currentBusiness) {
    return (
      <SafeAreaView style={dynamicStyles.loadingContainer}>
        <ActivityIndicator size="large" color={theme.loadingColor} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={dynamicStyles.container} edges={["top"]}>
      {/* Business Banner */}
      <View style={dynamicStyles.banner}>
        {/* On one team the banner opens the join sheet, on several it opens
            the picker (which carries its own join button). Never the sheet
            when there are other shops to reach: that tap is how you get to
            them. */}
        <TouchableOpacity
          style={styles.bannerTouchable}
          onPress={hasMultipleBusinesses ? handleSwitchBusiness : () => setJoinSheetOpen(true)}
          activeOpacity={0.7}
        >
          <BusinessChip business={currentBusiness} height={48} />

          <View style={styles.bannerInfo}>
            <Text style={dynamicStyles.businessName} numberOfLines={2}>
              {currentBusiness.name}
            </Text>
            <Text style={dynamicStyles.roleText}>
              {currentMembership?.role
                ? tCommon(`roles.${currentMembership.role}` as "roles.owner" | "roles.admin" | "roles.scanner")
                : tCommon("roles.scanner")}
            </Text>
          </View>
        </TouchableOpacity>

        <LanguagePicker />

        <TouchableOpacity
          style={styles.signOutButton}
          onPress={handleSignOut}
        >
          <SignOutIcon size={20} color={theme.primaryText} />
        </TouchableOpacity>
      </View>

      {/* Location selector (Pro multi-location). Picker when 2+ choices,
          static label when the user can only scan at one. */}
      {showLocationPicker && (
        <View style={styles.locationHeader}>
          <LocationPicker
            locations={scannableLocations}
            selectedLocation={selectedLocation}
            onSelect={selectLocation}
          />
        </View>
      )}
      {showLocationLabel && (
        <View style={styles.locationHeader}>
          <View style={[styles.locationLabel, { backgroundColor: withOpacity(theme.primaryText, 0.18) }]}>
            <MapPinIcon size={14} color={theme.primaryText} weight="fill" />
            <Text style={[styles.locationLabelText, { color: theme.primaryText }]} numberOfLines={1}>
              {selectedLocation?.name}
            </Text>
          </View>
        </View>
      )}

      <OfflineStatusStrip />

      {/* Main Content */}
      {billingPaused ? (
        <View style={dynamicStyles.pausedContent}>
          <BillingPausedScreen />
        </View>
      ) : (
        <LobbyMainContent
          qrSource={activeQRSource}
          qrLoading={activeQRLoading}
          isPaused={isPaused}
          isStranded={isStranded}
          managerName={managerName}
          hasMultipleBusinesses={hasMultipleBusinesses}
          onStartScanning={handleStartScanning}
          onSwitchBusiness={handleSwitchBusiness}
        />
      )}

      {/* GPS proximity nudge: you seem to be at another location you can
          access. Suggestion only — "keep" leaves the selection untouched. */}
      <ProximitySheet
        suggestion={isPaused || billingPaused ? null : proximitySuggestion}
        currentName={selectedLocation?.name ?? ""}
        onSwitch={() =>
          proximitySuggestion && selectLocation(proximitySuggestion.location.id)
        }
        onKeep={dismissSuggestion}
      />

      <JoinBusinessSheet
        visible={joinSheetOpen}
        onClose={() => setJoinSheetOpen(false)}
      />
    </SafeAreaView>
  );
}

// Static styles that don't depend on theme
const styles = StyleSheet.create({
  locationHeader: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  locationLabel: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 9999,
    backgroundColor: "rgba(255, 255, 255, 0.2)",
    alignSelf: "flex-start",
    maxWidth: "100%",
    marginTop: 4,
  },
  locationLabelText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "600",
    flexShrink: 1,
  },
  bannerTouchable: {
    flex: 1,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 12,
  },
  bannerInfo: {
    flex: 1,
  },
  signOutButton: {
    padding: 12,
    justifyContent: "center",
    alignItems: "center",
  },
});
