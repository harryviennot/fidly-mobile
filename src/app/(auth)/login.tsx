import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, StyleSheet, ActivityIndicator, Platform } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/auth-context";
import { AuthMethodChooser } from "@/components/auth/AuthMethodChooser";
import { EmailSignUpForm } from "@/components/auth/EmailSignUpForm";
import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { CreateBusinessSheet } from "@/components/auth/CreateBusinessSheet";
import {
  AuthScreen,
  AuthTextField,
  BlockButton,
  colors,
  spacing,
  type,
} from "@/components/auth-ui";
import { supabase } from "@/lib/supabase";
import { writeLastLogin, type LastLoginMethod } from "@/lib/last-login";
import { getUserMemberships } from "@/api/memberships";
import { classifyAuthError } from "@/lib/auth-errors";
import { shouldDropParkedCodeAfterSignIn } from "@/lib/join-code";
import { clearPendingJoinCode, readPendingJoinCode } from "@/lib/pending-join-code";
import { backFromPhase, initialAuthPhase, type AuthPhase } from "@/lib/login-phase";

export default function LoginScreen() {
  const { t } = useTranslation("login");
  const { t: tWelcome } = useTranslation("welcome");
  const router = useRouter();
  const { signIn } = useAuth();
  // `?phase=` lets a caller that already knows what someone needs skip the
  // chooser — the join flow sends code holders straight to sign-up rather than
  // showing them the same three providers a second time.
  const { phase: phaseParam } = useLocalSearchParams<{ phase?: string }>();
  const seededPhase = useRef(initialAuthPhase(phaseParam)).current;
  const [phase, setPhase] = useState<AuthPhase>(seededPhase);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [businessSheetOpen, setBusinessSheetOpen] = useState(false);
  const [oauthCallbackInFlight, setOauthCallbackInFlight] = useState(
    () =>
      Platform.OS === "web" &&
      typeof window !== "undefined" &&
      /[?&](code|error)=/.test(window.location.search)
  );
  const oauthHandledRef = useRef(false);
  // Someone arriving from the join flow has already typed a code and handed it
  // to us. The screen that used to say so is gone, and losing that reassurance
  // would leave them wondering whether they have to start over.
  const [codeParked, setCodeParked] = useState(false);
  useEffect(() => {
    let active = true;
    readPendingJoinCode()
      .then((pending) => {
        if (active) setCodeParked(!!pending);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Translate raw Supabase error messages into friendly, localised copy.
  // The classification itself lives in a pure module so the OAuth path in
  // AuthMethodChooser uses exactly the same rules (STA-246: it used to have
  // none, and flattened every provider failure into "try again").
  const translateError = useCallback(
    (message: string, code?: string) =>
      t(`errors.${classifyAuthError(message, code)}` as "errors.generic"),
    [t]
  );

  // After ANY successful auth, ensure the user has at least one membership.
  // Scanner-app is still invite-only, but a memberless user is no longer signed
  // back out: they keep the session and land on the join screen, one field away
  // from being in (STA-246). Signing them out was the dead end that made a
  // *successful* Google sign-in look like a failed one.
  const enforceInviteOnly = useCallback(async (): Promise<boolean> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;
    try {
      const memberships = await getUserMemberships(user.id);
      if (shouldDropParkedCodeAfterSignIn(memberships.length)) {
        // This session is not the one the parked code was typed for: they are
        // going to their own lobby, so the code would just sit in storage
        // waiting for whoever picks the phone up next.
        void clearPendingJoinCode();
        return true;
      }
      router.replace("/join");
      return false;
    } catch {
      // If membership fetch fails, leave the session intact and let the
      // protected layout handle the error. Don't block login on transient
      // API failures.
      return true;
    }
  }, [router]);

  // Web-only: handle the OAuth provider redirect (?code=...). With the
  // @supabase/ssr browser client we use PKCE, so we must call
  // exchangeCodeForSession explicitly. The verifier cookie was set on the
  // shared parent domain by signInWithOAuth before the redirect.
  useEffect(() => {
    if (Platform.OS !== "web") return;
    if (typeof window === "undefined") return;
    if (oauthHandledRef.current) return;

    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const oauthError = params.get("error");
    const oauthErrorDescription = params.get("error_description");

    if (!code && !oauthError) return;

    oauthHandledRef.current = true;

    const stripUrl = () => {
      window.history.replaceState({}, "", window.location.pathname);
    };

    if (oauthError) {
      setError(translateError(oauthErrorDescription ?? oauthError));
      setOauthCallbackInFlight(false);
      stripUrl();
      return;
    }

    (async () => {
      try {
        const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(
          code!
        );
        if (exchangeError) {
          setError(translateError(exchangeError.message));
          setOauthCallbackInFlight(false);
          stripUrl();
          return;
        }

        const { data: { user } } = await supabase.auth.getUser();
        const provider = user?.app_metadata?.provider;
        if (provider === "google" || provider === "apple") {
          await writeLastLogin(provider as LastLoginMethod, user?.email ?? undefined);
        }

        stripUrl();
        await enforceInviteOnly();
      } catch {
        setError(t("errors.unexpected"));
        stripUrl();
      } finally {
        setOauthCallbackInFlight(false);
      }
    })();
  }, [translateError, enforceInviteOnly, t]);

  const handleEmailLogin = async () => {
    if (!email || !password) {
      setError(t("errors.required"));
      return;
    }

    setError(null);
    setLoading(true);

    try {
      const { error: signInError } = await signIn(email, password);
      if (signInError) {
        setError(translateError(signInError.message));
        return;
      }
      await enforceInviteOnly();
    } catch {
      setError(t("errors.unexpected"));
    } finally {
      setLoading(false);
    }
  };

  // Back goes one phase at a time, and out to the welcome screen from the
  // first: this screen is pushed from there, so leaving it must feel like
  // stepping back rather than landing somewhere new.
  const handleBack = () => {
    setError(null);
    const target = backFromPhase({ phase, seeded: seededPhase !== "choose" });
    if (target === "leave") {
      router.back();
      return;
    }
    setPhase(target);
  };

  // Moves to the sign-in form. An address handed over from the sign-up or reset
  // step replaces what was typed; the password never carries over.
  const openCredentials = (prefillEmail?: string) => {
    if (prefillEmail) setEmail(prefillEmail);
    setPassword("");
    setError(null);
    setPhase("credentials");
  };

  const openForgotPassword = (prefillEmail?: string) => {
    if (prefillEmail) setEmail(prefillEmail);
    setPassword("");
    setError(null);
    setPhase("forgot");
  };

  if (oauthCallbackInFlight) {
    return (
      <AuthScreen>
        <View style={styles.connecting}>
          <ActivityIndicator size="large" color={colors.brand} />
          <Text style={styles.connectingText}>{t("oauth.connecting")}</Text>
        </View>
      </AuthScreen>
    );
  }

  // Deliberately NOT "Get started": next to "Create an account" (which makes an
  // employee account right here) a second vague CTA is how someone ends up
  // owning an empty business by accident. This one names the audience.
  const businessFooter = (
    <BlockButton
      variant="quiet"
      title={tWelcome("businessLink")}
      onPress={() => setBusinessSheetOpen(true)}
    />
  );

  return (
    <>
      {phase === "choose" ? (
        <AuthScreen
          title={t("title")}
          subtitle={t("subtitle")}
          onBack={handleBack}
          backLabel={t("back")}
          error={error}
          footer={businessFooter}
        >
          <AuthMethodChooser
            disabled={loading}
            onChooseEmail={() => {
              setPhase("credentials");
              setError(null);
            }}
            onSuccess={enforceInviteOnly}
            onError={(message) => setError(message)}
          />
        </AuthScreen>
      ) : phase === "signup" ? (
        <AuthScreen
          onBack={handleBack}
          backLabel={t("back")}
          // The form carries its own heading and actions for both of its
          // steps, so it goes in the body slot as one block rather than being
          // split across the frame's head and actions.
          body={
            <EmailSignUpForm
              // A brand-new employee has no memberships, so this lands them
              // on the join screen with the code still to enter.
              onSuccess={enforceInviteOnly}
              // Says "we've kept your code" in the form's own subtitle rather
              // than in a second box above it saying the same thing.
              codeParked={codeParked}
              onSwitchToSignIn={openCredentials}
              onForgotPassword={openForgotPassword}
            />
          }
        />
      ) : phase === "forgot" ? (
        <ForgotPasswordForm
          email={email}
          onEmailChange={setEmail}
          onBack={handleBack}
          onBackToSignIn={() => openCredentials()}
        />
      ) : (
        <AuthScreen
          title={t("emailTitle")}
          subtitle={t("emailSubtitle")}
          onBack={handleBack}
          backLabel={t("back")}
          error={error}
          footer={businessFooter}
          body={
            <View style={styles.fields}>
              <AuthTextField
                label={t("email")}
                placeholder={t("emailPlaceholder")}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                keyboardType="email-address"
                autoComplete="email"
                editable={!loading}
              />
              <AuthTextField
                label={t("password")}
                placeholder={t("passwordPlaceholder")}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoComplete="password"
                editable={!loading}
              />
            </View>
          }
        >
          <BlockButton
            variant="primary"
            title={t("signIn")}
            onPress={handleEmailLogin}
            loading={loading}
            disabled={loading}
          />
          <BlockButton
            variant="quiet"
            title={t("forgotCta")}
            onPress={() => openForgotPassword()}
          />
          <BlockButton
            variant="quiet"
            title={t("signupCta")}
            onPress={() => {
              setPhase("signup");
              setError(null);
            }}
          />
        </AuthScreen>
      )}

      <CreateBusinessSheet
        visible={businessSheetOpen}
        onClose={() => setBusinessSheetOpen(false)}
        onUseCode={() => router.push("/join")}
      />
    </>
  );
}

const styles = StyleSheet.create({
  connecting: {
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.lg,
    paddingVertical: spacing.xxl,
  },
  connectingText: {
    ...type.body,
    color: colors.inkSoft,
  },
  fields: {
    gap: spacing.lg,
    paddingBottom: spacing.xs,
  },
});
