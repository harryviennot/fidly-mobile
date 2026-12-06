import { useCallback } from "react";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useAlert } from "@/contexts/alert-context";
import { useAuth } from "@/contexts/auth-context";
import { useOfflineQueue } from "@/contexts/offline-queue-context";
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
 * Scans saved on this phone and not yet sent would be deleted by signing out,
 * so with any waiting the employee is asked first; confirming deletes them and
 * their reminders, then signs out.
 *
 * Every sign-out in the app goes through this, so the rule holds wherever the
 * button happens to live.
 */
export function useSignOut(): () => void {
  const { signOut } = useAuth();
  const router = useRouter();
  const { alert } = useAlert();
  const { t, i18n } = useTranslation("offline");
  const { t: tCommon } = useTranslation("common");
  const { waitingCount, clearForSignOut } = useOfflineQueue();

  const signOutNow = useCallback(() => {
    // Route on both paths: a failed local sign-out still cleared the session in
    // memory, so leaving the person on a protected screen would be worse.
    void signOut().finally(() => router.replace("/(auth)/welcome"));
  }, [signOut, router]);

  return useCallback(() => {
    if (waitingCount > 0) {
      const form = selectPluralForm(i18n.language, waitingCount);
      alert(t("signOut.title"), t(`signOut.message_${form}`, { count: waitingCount }), [
        { text: tCommon("signOutConfirmNo"), style: "cancel" },
        {
          text: t("signOut.confirm"),
          style: "destructive",
          onPress: () => {
            void clearForSignOut().finally(() => signOutNow());
          },
        },
      ]);
      return;
    }
    signOutNow();
  }, [waitingCount, i18n.language, alert, t, tCommon, clearForSignOut, signOutNow]);
}
