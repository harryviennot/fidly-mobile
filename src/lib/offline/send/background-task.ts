/**
 * Sends waiting scans while the app is not on screen: best effort, on top of
 * the foreground loop. Android runs it about every 15 minutes when online; iOS
 * runs it when it decides, and never after the app was swiped away.
 *
 * The task is defined here at module scope, and `app/_layout.tsx` imports this
 * file first, so the definition exists in every launch, including the one the
 * system makes to run it. It is registered only while scans wait.
 */

import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";
import { ensureLiveSession, sessionRefresher } from "@/lib/supabase";
import { drain } from "./drain";
import { runBackgroundSend } from "./background-run";
import { getPhoneQueueStore } from "../queue/phone-queue";
import { cancelReminders, rescheduleReminders } from "../reminders/reminders";
import { sendQueuedScan } from "./send-request";

export const OFFLINE_SEND_TASK = "stampeo-offline-send";

/** The task's own pace: the system treats it as a minimum, and 15 minutes is the floor. */
const MINIMUM_INTERVAL_MINUTES = 15;

/**
 * The employee the stored session belongs to, once a live session exists. Both
 * steps share the app's single session refresh, so this run never refreshes the
 * session on its own account.
 */
async function signedInUserId(): Promise<string | null> {
  if (!(await ensureLiveSession())) return null;
  const { data } = await sessionRefresher.refresh();
  return data.session?.user.id ?? null;
}

TaskManager.defineTask(OFFLINE_SEND_TASK, async () => {
  const outcome = await runBackgroundSend({
    getUserId: signedInUserId,
    store: getPhoneQueueStore(),
    send: sendQueuedScan,
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    drain,
    reminders: {
      reschedule: (waiting) => rescheduleReminders(waiting, { keepCadence: true }),
      cancelAll: cancelReminders,
    },
    unregisterTask: () => syncBackgroundTask(false),
  });
  return outcome === "success"
    ? BackgroundTask.BackgroundTaskResult.Success
    : BackgroundTask.BackgroundTaskResult.Failed;
});

/** Registers the task while scans wait and unregisters it once the queue is empty. */
export async function syncBackgroundTask(hasWaiting: boolean): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    if (hasWaiting) {
      await BackgroundTask.registerTaskAsync(OFFLINE_SEND_TASK, { minimumInterval: MINIMUM_INTERVAL_MINUTES });
    } else {
      await BackgroundTask.unregisterTaskAsync(OFFLINE_SEND_TASK);
    }
  } catch (error) {
    // A simulator or a restricted device: sending in the foreground still works.
    console.warn("[offline] background task not updated:", error instanceof Error ? error.message : error);
  }
}
