import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { AppState, Platform } from "react-native";
import { router } from "expo-router";
import { useAuth } from "@/contexts/auth-context";
import { getIsOnline, useConnectivity } from "@/hooks/useConnectivity";
import { syncBackgroundTask } from "@/lib/offline/background-task";
import { getPhoneQueueStore } from "@/lib/offline/phone-queue";
import {
  EMPTY_QUEUE_STATE,
  RETRY_INTERVAL_MS,
  createQueueController,
  shouldRetryLater,
  type OfflineQueueState,
  type SaveResult,
} from "@/lib/offline/queue-controller";
import {
  askReminderPermissionOnce,
  cancelReminders,
  configureReminders,
  onReminderTapped,
  rescheduleReminders,
} from "@/lib/offline/reminders";
import { sendQueuedScan } from "@/lib/offline/send-request";
import type { NewQueuedScan, QueuedScan } from "@/lib/offline/types";

export interface OfflineQueueValue extends OfflineQueueState {
  /** False on the web build and while nobody is signed in: nothing can be saved. */
  enabled: boolean;
  waitingCount: number;
  /** Saves a scan for the signed-in employee. Never throws. */
  save: (scan: Omit<NewQueuedScan, "userId">) => Promise<SaveResult>;
  /** Forgets one scan (a not-added one the employee dismissed). */
  remove: (clientKey: string) => Promise<void>;
  /** Deletes this employee's saved scans and their reminders, for sign-out. */
  clearForSignOut: () => Promise<void>;
  findRecentForCard: (businessId: string, qrId: string) => Promise<QueuedScan | null>;
  /** A scan screen opened: sending pauses until the returned function is called. */
  scanScreenOpened: () => () => void;
}

const INERT: OfflineQueueValue = {
  ...EMPTY_QUEUE_STATE,
  enabled: false,
  waitingCount: 0,
  save: async () => ({ ok: false, reason: "storage" }),
  remove: async () => {},
  clearForSignOut: async () => {},
  findRecentForCard: async () => null,
  scanScreenOpened: () => () => {},
};

const OfflineQueueContext = createContext<OfflineQueueValue>(INERT);

/** The queue of scans saved while offline, for the signed-in employee. */
export function useOfflineQueue(): OfflineQueueValue {
  return useContext(OfflineQueueContext);
}

/** Tells the queue a scan screen is open for as long as the calling component is mounted. */
export function useScanScreenOpen(): void {
  const { scanScreenOpened } = useOfflineQueue();
  useEffect(() => scanScreenOpened(), [scanScreenOpened]);
}

const after = (ms: number, fn: () => void) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Owns the offline queue for the signed-in employee and runs the send loop on
 * app start, reconnect, foreground, a scan screen closing, and every two minutes
 * while the last run left scans waiting on a server problem. Inert on the web.
 */
export function OfflineQueueProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const { isOnline } = useConnectivity();
  const [ready, setReady] = useState(false);

  const controller = useMemo(() => {
    if (Platform.OS === "web" || !userId) return null;
    return createQueueController({
      store: getPhoneQueueStore(),
      userId,
      send: sendQueuedScan,
      now: Date.now,
      sleep,
      after,
      canSend: getIsOnline,
      onEmptied: () => {
        void cancelReminders();
        void syncBackgroundTask(false);
      },
    });
  }, [userId]);

  const subscribe = useCallback(
    (listener: () => void) => (controller ? controller.subscribe(listener) : () => {}),
    [controller],
  );
  const snapshot = useCallback(() => (controller ? controller.getState() : EMPTY_QUEUE_STATE), [controller]);
  const state = useSyncExternalStore(subscribe, snapshot, snapshot);
  const waitingCount = state.waiting.length;

  // Load what is on the phone, then send it: app start and sign-in.
  useEffect(() => {
    if (!controller) {
      setReady(false);
      return;
    }
    let active = true;
    void controller.run().finally(() => {
      if (active) setReady(true);
    });
    return () => {
      active = false;
      controller.dispose();
    };
  }, [controller]);

  // Reconnect: send what piled up while the phone had no connection.
  const wasOnline = useRef(isOnline);
  useEffect(() => {
    if (controller && isOnline && !wasOnline.current) void controller.run();
    wasOnline.current = isOnline;
  }, [controller, isOnline]);

  // Foreground sends; leaving the screen with scans waiting schedules the reminders.
  useEffect(() => {
    if (!controller) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        void controller.run();
      } else if (next === "background") {
        void controller.refresh().then(() => rescheduleReminders(controller.getState().waiting, { keepCadence: false }));
      }
    });
    return () => subscription.remove();
  }, [controller]);

  // A server problem left scans waiting: try again every two minutes while online.
  useEffect(() => {
    if (!controller) return;
    if (!shouldRetryLater({ lastEnd: state.lastEnd, online: isOnline, waiting: waitingCount })) return;
    const id = setInterval(() => void controller.run(), RETRY_INTERVAL_MS);
    return () => clearInterval(id);
  }, [controller, state.lastEnd, isOnline, waitingCount]);

  // The background task is registered while scans wait and unregistered when none do.
  useEffect(() => {
    if (controller && ready) void syncBackgroundTask(waitingCount > 0);
  }, [controller, ready, waitingCount]);

  // Reminders look the same in every state; tapping one opens the lobby, which sends.
  useEffect(() => {
    if (Platform.OS === "web") return;
    void configureReminders();
    return onReminderTapped(() => {
      try {
        router.dismissTo("/lobby");
      } catch {
        // Not ready to navigate: the start-up route lands on the lobby anyway.
      }
    });
  }, []);

  const save = useCallback(
    async (scan: Omit<NewQueuedScan, "userId">): Promise<SaveResult> => {
      if (!controller) return { ok: false, reason: "storage" };
      const result = await controller.save(scan);
      // The first scan saved offline is when notifications are asked about, never at launch.
      if (result.ok) void askReminderPermissionOnce();
      return result;
    },
    [controller],
  );

  const value = useMemo<OfflineQueueValue>(() => {
    if (!controller) return INERT;
    return {
      ...state,
      enabled: true,
      waitingCount,
      save,
      remove: controller.remove,
      clearForSignOut: controller.clearForSignOut,
      findRecentForCard: controller.findRecentForCard,
      scanScreenOpened: controller.scanScreenOpened,
    };
  }, [controller, state, waitingCount, save]);

  return <OfflineQueueContext.Provider value={value}>{children}</OfflineQueueContext.Provider>;
}
