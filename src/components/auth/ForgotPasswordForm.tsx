import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/auth-context";
import { isPlausibleEmail, resetRequestOutcome } from "@/lib/auth/password-reset";
import {
  AuthScreen,
  AuthTextField,
  BlockButton,
  colors,
  spacing,
  type,
} from "@/components/auth-ui";

type Step = "form" | "sent";

interface ForgotPasswordFormProps {
  /** The screen's email; the owning screen keeps it. */
  email: string;
  onEmailChange: (email: string) => void;
  /** The back arrow in the top bar. */
  onBack: () => void;
  /** "Back to sign in" once the link has been sent. */
  onBackToSignIn: () => void;
}

const RESEND_COOLDOWN_SECONDS = 60;

/**
 * Ask for a password reset email, from the sign-in screen.
 *
 * Two steps on one screen: the address, then a "check your email" state. The
 * sent state never says whether the address has an account, because Supabase
 * answers the same either way and we do not want to be the place that leaks it.
 * Setting the new password happens on the website, in the browser the link
 * opens in; the employee comes back here to sign in.
 */
export function ForgotPasswordForm({
  email,
  onEmailChange,
  onBack,
  onBackToSignIn,
}: ForgotPasswordFormProps) {
  const { t } = useTranslation("login");
  const { resetPassword } = useAuth();

  const [step, setStep] = useState<Step>("form");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  // Read synchronously, unlike `loading`, so two quick taps send one request.
  const inFlight = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const handleSend = useCallback(async () => {
    if (inFlight.current || cooldown > 0) return;
    if (!isPlausibleEmail(email)) {
      setError(t("errors.invalidEmail"));
      return;
    }
    inFlight.current = true;
    setError(null);
    setLoading(true);
    try {
      const { error: resetError } = await resetPassword(email);
      const outcome = resetRequestOutcome(resetError);
      if (outcome !== "sent") {
        setError(t(`errors.${outcome}` as "errors.generic"));
        return;
      }
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setStep("sent");
    } catch {
      setError(t("errors.unexpected"));
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [cooldown, email, resetPassword, t]);

  if (step === "sent") {
    return (
      <AuthScreen
        title={t("forgot.sentTitle")}
        subtitle={t("forgot.sentSubtitle", { email: email.trim() })}
        onBack={onBack}
        backLabel={t("back")}
        error={error}
        body={
          <View style={styles.notes}>
            <Text style={styles.steps}>{t("forgot.sentSteps")}</Text>
            <Text style={styles.hint}>{t("forgot.sentHint")}</Text>
          </View>
        }
      >
        <BlockButton variant="primary" title={t("forgot.backToSignIn")} onPress={onBackToSignIn} />
        <BlockButton
          variant="quiet"
          title={cooldown > 0 ? t("forgot.resendIn", { seconds: cooldown }) : t("forgot.resend")}
          onPress={handleSend}
          loading={loading}
          disabled={loading || cooldown > 0}
        />
      </AuthScreen>
    );
  }

  return (
    <AuthScreen
      title={t("forgot.title")}
      subtitle={t("forgot.subtitle")}
      onBack={onBack}
      backLabel={t("back")}
      error={error}
      body={
        <AuthTextField
          label={t("email")}
          placeholder={t("emailPlaceholder")}
          value={email}
          onChangeText={(value) => {
            onEmailChange(value);
            if (error) setError(null);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          autoComplete="email"
          returnKeyType="send"
          onSubmitEditing={handleSend}
          editable={!loading}
        />
      }
    >
      <BlockButton
        variant="primary"
        title={t("forgot.send")}
        onPress={handleSend}
        loading={loading}
        disabled={loading}
      />
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  notes: { gap: spacing.md },
  steps: { ...type.lead, color: colors.ink },
  hint: { ...type.body, color: colors.inkSoft },
});
