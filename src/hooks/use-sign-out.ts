import { useCallback } from "react";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useAlert } from "@/contexts/alert-context";
import { useAuth } from "@/contexts/auth-context";
import { useOfflineQueue } from "@/contexts/offline-queue-context";
import { signOutSteps } from "@/lib/offline/queue/sign-out-plan";
import { selectPluralForm } from "@/utils/plural";

/**
 * Sign out and land on the welcome screen.
 *
 * The navigation is explicit on purpose. Clearing the session flips
 * `Stack.Protected` back to the `(auth)` group, but expo-router restores that
 * group at whichever screen it was last on — which is the sign-in form for
 * anyone who signed in with a password, and a code field for anyone who came
 * through `/join` (that route sits outside both groups, so the flip does not
 * move it at all). Neither is where someone who just signed out should be.
 *
 * Whatever the employee saved on the phone is deleted with them. Scans still
 * waiting get their own question, which replaces the generic one (`confirm`)
 * rather than following it; refused scans are deleted without asking.
 *
 * Every sign-out in the app goes through this, so the rule holds wherever the
 * button happens to live. `confirm` makes it ask "are you sure?" first.
 */
export function useSignOut(options: { confirm?: boolean } = {}): () => void {
  const confirm = options.confirm ?? false;
  const { signOut } = useAuth();
  const router = useRouter();
  const { alert } = useAlert();
  const { t, i18n } = useTranslation("offline");
  const { t: tCommon } = useTranslation("common");
  const { waitingCount, notAdded, clearForSignOut } = useOfflineQueue();
  const notAddedCount = notAdded.length;

  const signOutNow = useCallback(() => {
    // Route on both paths: a failed local sign-out still cleared the session in
    // memory, so leaving the person on a protected screen would be worse.
    void signOut().finally(() => router.replace("/(auth)/welcome"));
  }, [signOut, router]);

  return useCallback(() => {
    const steps = signOutSteps({ waiting: waitingCount, notAdded: notAddedCount, confirm });
    const proceed = () => {
      if (steps.clearQueue) void clearForSignOut().finally(() => signOutNow());
      else signOutNow();
    };

    if (steps.ask === "scans") {
      const form = selectPluralForm(i18n.language, waitingCount);
      alert(t("signOut.title"), t(`signOut.message_${form}`, { count: waitingCount }), [
        { text: tCommon("signOutConfirmNo"), style: "cancel" },
        { text: t("signOut.confirm"), style: "destructive", onPress: proceed },
      ]);
    } else if (steps.ask === "generic") {
      alert(tCommon("signOutConfirmTitle"), tCommon("signOutConfirmMessage"), [
        { text: tCommon("signOutConfirmNo"), style: "cancel" },
        { text: tCommon("signOutConfirmYes"), style: "destructive", onPress: proceed },
      ]);
    } else {
      proceed();
    }
  }, [waitingCount, notAddedCount, confirm, i18n.language, alert, t, tCommon, clearForSignOut, signOutNow]);
}
