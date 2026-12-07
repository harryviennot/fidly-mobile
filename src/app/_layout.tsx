import "@/lib/offline/send/background-task";
import { ActivityIndicator, View, StyleSheet, Platform } from "react-native";
import { Stack, useNavigationContainerRef } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import Constants from "expo-constants";
import * as Sentry from "@sentry/react-native";
import * as SentryReact from "@sentry/react";
import { useEffect, useState } from "react";
import "@/global.css";
import "@/locales/i18n";
import { restoreStoredLanguage } from "@/lib/app-language";
import { AuthProvider, useAuth } from "@/contexts/auth-context";
import { BusinessProvider } from "@/contexts/business-context";
import { OfflineQueueProvider } from "@/contexts/offline-queue-context";
import { ThemeProvider } from "@/contexts/theme-context";
import { AlertProvider } from "@/contexts/alert-context";
import { LocationProvider } from "@/contexts/location-context";
import { UpdateGateProvider, useUpdateGate } from "@/contexts/update-gate-context";
import { ForceUpdateScreen } from "@/components/ForceUpdateScreen";
import { AUTH_TRANSITION } from "@/lib/transitions";
import { WEB_REPLAY_PRIVACY, resolveSentryEnvironment } from "@/lib/sentry-environment";

const sentryDsn = Constants.expoConfig?.extra?.sentryDsn as string | undefined;
const appVariant = resolveSentryEnvironment(
  Constants.expoConfig?.extra?.appVariant,
  __DEV__
);
const release = `${Constants.expoConfig?.name ?? "stampeo-scanner"}@${Constants.expoConfig?.version ?? "0.0.0"}`;
const tracesSampleRate = appVariant === "production" ? 0.1 : 1.0;

const navigationIntegration = Sentry.reactNavigationIntegration({
  enableTimeToInitialDisplay: true,
});

if (sentryDsn) {
  if (Platform.OS === "web") {
    SentryReact.init({
      dsn: sentryDsn,
      environment: appVariant,
      release,
      tracesSampleRate,
      sendDefaultPii: false,
      integrations: [
        SentryReact.browserTracingIntegration(),
        SentryReact.replayIntegration(WEB_REPLAY_PRIVACY),
      ],
      replaysSessionSampleRate: appVariant === "production" ? 0.1 : 1.0,
      replaysOnErrorSampleRate: 1.0,
    });
  } else {
    Sentry.init({
      dsn: sentryDsn,
      environment: appVariant,
      release,
      tracesSampleRate,
      sendDefaultPii: false,
      integrations: [navigationIntegration],
      enableNativeFramesTracking: true,
    });
  }
}

function RootNavigator() {
  const { user, loading: authLoading } = useAuth();
  const { status: updateStatus, storeUrl } = useUpdateGate();

  // Force-update gate. Rendered as an always-mounted native modal so it can slide
  // up from the bottom over whatever is showing (auth spinner or the app itself)
  // the moment the backend reports this build is below the minimum. It's
  // undismissable. "ok"/"unknown" (initial or failed check) keep it hidden, so
  // the gate never blocks or delays login.
  const forceUpdateGate = (
    <ForceUpdateScreen
      visible={updateStatus === "update_required"}
      storeUrl={storeUrl}
    />
  );

  if (authLoading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#f97316" />
        {forceUpdateGate}
      </View>
    );
  }

  const isLoggedIn = !!user;

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, ...AUTH_TRANSITION }}>
        <Stack.Protected guard={isLoggedIn}>
          <Stack.Screen name="(protected)" />
        </Stack.Protected>
        <Stack.Protected guard={!isLoggedIn}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
        <Stack.Screen name="index" options={{ animation: "none" }} />
      </Stack>
      {forceUpdateGate}
    </>
  );
}

function RootLayout() {
  const navigationRef = useNavigationContainerRef();
  // i18n boots on the device language synchronously; a saved manual override
  // lives in storage and only lands a tick later. Hold the first render until
  // it has been applied so no screen flashes in the wrong language.
  const [languageReady, setLanguageReady] = useState(false);

  useEffect(() => {
    if (Platform.OS !== "web" && navigationRef?.current) {
      navigationIntegration.registerNavigationContainer(navigationRef);
    }
  }, [navigationRef]);

  useEffect(() => {
    // Never let a storage failure hold the app on the spinner.
    restoreStoredLanguage()
      .catch(() => {})
      .finally(() => setLanguageReady(true));
  }, []);

  if (!languageReady) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#f97316" />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <AuthProvider>
        <UpdateGateProvider>
          <BusinessProvider>
            <OfflineQueueProvider>
              <ThemeProvider>
                <AlertProvider>
                  <LocationProvider>
                    <RootNavigator />
                  </LocationProvider>
                </AlertProvider>
              </ThemeProvider>
            </OfflineQueueProvider>
          </BusinessProvider>
        </UpdateGateProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}

export default Platform.OS === "web"
  ? SentryReact.withErrorBoundary(RootLayout, {})
  : Sentry.wrap(RootLayout);

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#f0efe9",
  },
});
