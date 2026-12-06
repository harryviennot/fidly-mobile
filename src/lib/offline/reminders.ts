/**
 * Local reminders that scans are still waiting on this phone.
 *
 * Over `expo-notifications`, local only: no push token is ever requested. The
 * decisions (which reminders, when, what to cancel) are `planReminders`; this
 * file asks permission, schedules under the plan's fixed identifiers and reacts
 * to a tap. Every call is best-effort: a notification problem never reaches a scan.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import i18n from "@/locales/i18n";
import { selectPluralForm } from "@/utils/plural";
import {
  REMINDER_ID_PREFIX,
  planReminders,
  type PlannedReminder,
  type ReminderPermission,
  type ReminderPlan,
} from "./reminder-plan";
import type { QueuedScan } from "./types";

const CHANNEL_ID = "offline-scans";
const ASKED_KEY = "offline-reminders-asked";
const SCHEDULED_KEY = "offline-reminders-scheduled";

const supported = () => Platform.OS !== "web";

/** Whether the phone allows notifications right now, without asking. */
export async function getReminderPermission(): Promise<ReminderPermission> {
  if (!supported()) return "denied";
  try {
    const status = await Notifications.getPermissionsAsync();
    if (status.granted || status.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) {
      return "granted";
    }
    return status.status === Notifications.PermissionStatus.DENIED ? "denied" : "undetermined";
  } catch {
    return "denied";
  }
}

/**
 * Asks for notification permission, once ever, the first time a scan is saved
 * offline. Called from nowhere else: never at launch. A refusal is final here.
 */
export async function askReminderPermissionOnce(): Promise<ReminderPermission> {
  const current = await getReminderPermission();
  if (!supported() || current !== "undetermined") return current;
  try {
    if ((await AsyncStorage.getItem(ASKED_KEY)) !== null) return current;
    await AsyncStorage.setItem(ASKED_KEY, new Date().toISOString());
    await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
  } catch {
    return current;
  }
  return getReminderPermission();
}

function text(key: string, count: number): string {
  const form = selectPluralForm(i18n.language, count);
  return String(i18n.t(`offline:reminder.${key}_${form}` as never, { count } as never));
}

function contentFor(reminder: PlannedReminder, count: number) {
  return reminder.kind === "last"
    ? {
        title: String(i18n.t("offline:reminder.lastTitle" as never)),
        body: String(i18n.t("offline:reminder.lastBody" as never)),
      }
    : { title: String(i18n.t("offline:reminder.title" as never)), body: text("body", count) };
}

async function readScheduledTimes(): Promise<number[]> {
  try {
    const raw = await AsyncStorage.getItem(SCHEDULED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((at): at is number => typeof at === "number") : [];
  } catch {
    return [];
  }
}

/** Cancels what the plan says, then schedules its reminders under their fixed identifiers. */
export async function applyReminderPlan(plan: ReminderPlan, waitingCount: number): Promise<void> {
  if (!supported()) return;
  for (const id of plan.cancel) {
    await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
  }
  for (const reminder of plan.schedule) {
    await Notifications.scheduleNotificationAsync({
      identifier: reminder.id,
      content: contentFor(reminder, waitingCount),
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(reminder.at),
        channelId: CHANNEL_ID,
      },
    });
  }
  await AsyncStorage.setItem(SCHEDULED_KEY, JSON.stringify(plan.schedule.map((r) => r.at))).catch(() => {});
}

/**
 * Re-plans the reminders for the scans waiting now. `keepCadence` is for a
 * background run, so repeated runs do not push the first reminder back.
 */
export async function rescheduleReminders(
  waiting: QueuedScan[],
  options: { keepCadence: boolean },
): Promise<void> {
  if (!supported()) return;
  try {
    const plan = planReminders({
      waiting,
      now: Date.now(),
      permission: await getReminderPermission(),
      existingAts: options.keepCadence ? await readScheduledTimes() : [],
      keepCadence: options.keepCadence,
    });
    await applyReminderPlan(plan, waiting.length);
  } catch (error) {
    console.warn("[offline] could not schedule reminders:", error instanceof Error ? error.message : error);
  }
}

/** Nothing is waiting any more (or the employee signed out): no reminders. */
export async function cancelReminders(): Promise<void> {
  await rescheduleReminders([], { keepCadence: false });
}

/** The channel Android needs and how a reminder looks while the app is open. Call once. */
export async function configureReminders(): Promise<void> {
  if (!supported()) return;
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: String(i18n.t("offline:reminder.channel" as never)),
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }
  } catch (error) {
    console.warn("[offline] could not set up reminders:", error instanceof Error ? error.message : error);
  }
}

/**
 * Calls `onOpen` when the employee taps one of these reminders while the app is
 * running or in the background. A tap that launches the app lands on the lobby
 * through the normal start-up route.
 */
export function onReminderTapped(onOpen: () => void): () => void {
  if (!supported()) return () => {};
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    if (response.notification.request.identifier.startsWith(REMINDER_ID_PREFIX)) onOpen();
  });
  return () => subscription.remove();
}
