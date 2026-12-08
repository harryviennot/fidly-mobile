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
import { ensureLiveSession } from "@/lib/supabase";
import { syncBackgroundTask } from "@/lib/offline/send/background-task";
import { getPhoneQueueStore } from "@/lib/offline/queue/phone-queue";
import {
  EMPTY_QUEUE_STATE,
  RETRY_INTERVAL_MS,
  createQueueController,
  type OfflineQueueState,
  type QueueController,
  type SaveResult,
} from "@/lib/offline/queue/queue-controller";
import { cancelReminders, configureReminders, onReminderTapped, rescheduleReminders } from "@/lib/offline/reminders/reminders";
import { sendQueuedScan } from "@/lib/offline/send/send-request";
import {
  actionsFor,
  performActions,
  shouldRetryLater,
  type QueueEffects,
  type QueueEvent,
} from "@/lib/offline/queue/triggers";
import type { NewQueuedScan, QueuedScan } from "@/lib/offline/queue/types";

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
  /** A waiting scan for this card saved in the last ten minutes. */
  findRecentForCard: (businessId: string, qrId: string) => Promise<QueuedScan | null>;
  /** A waiting scan for this card of any age. */
  findWaitingForCard: (businessId: string, qrId: string) => Promise<QueuedScan | null>;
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
  findWaitingForCard: async () => null,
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

/** A queue for one employee together with the way events reach it. */
interface LiveQueue {
  controller: QueueController;
  dispatch: (event: QueueEvent) => void;
  /** The queue has been read from the phone: the task may now follow what waits. */
  markReady: () => void;
}

function effectsFor(controller: QueueController): QueueEffects {
  return {
    run: () => controller.run(),
    refresh: () => controller.refresh(),
    rescheduleReminders: () => rescheduleReminders(controller.getState().waiting, { keepCadence: false }),
    cancelReminders,
    syncTask: syncBackgroundTask,
  };
}

function startQueue(userId: string): LiveQueue {
  let ready = false;
  const dispatch = (event: QueueEvent) => {
    void performActions(actionsFor(event, { online: getIsOnline(), ready }), effectsFor(controller));
  };
  const controller = createQueueController({
    store: getPhoneQueueStore(),
    userId,
    send: sendQueuedScan,
    now: Date.now,
    sleep,
    after,
    // Nothing goes out without a connection and a real session.
    canSend: async () => getIsOnline() && (await ensureLiveSession()),
    onEmptied: () => dispatch({ kind: "queue_emptied" }),
  });
  return { controller, dispatch, markReady: () => void (ready = true) };
}

/**
 * Owns the offline queue for the signed-in employee. App events become
 * `QueueEvent`s; what each one does is `actionsFor` (lib/offline/queue/triggers).
 * Inert on the web.
 */
export function OfflineQueueProvider({ children }: { children: ReactNode }) {
  const { user, isOfflineSession } = useAuth();
  const userId = user?.id ?? null;
  const { isOnline } = useConnectivity();
  const [live, setLive] = useState<LiveQueue | null>(null);
  const [readyQueue, setReadyQueue] = useState<LiveQueue | null>(null);
  const controller = live?.controller ?? null;
  const ready = live !== null && readyQueue === live;

  // One queue per signed-in employee; leaving ends its run, even one asleep on a rate limit.
  useEffect(() => {
    if (Platform.OS === "web" || !userId) return;
    const started = startQueue(userId);
    setLive(started);
    return () => {
      started.controller.dispose();
      setLive(null);
    };
  }, [userId]);

  const subscribe = useCallback(
    (listener: () => void) => (controller ? controller.subscribe(listener) : () => {}),
    [controller],
  );
  const snapshot = useCallback(() => (controller ? controller.getState() : EMPTY_QUEUE_STATE), [controller]);
  const state = useSyncExternalStore(subscribe, snapshot, snapshot);
  const waitingCount = state.waiting.length;

  // Read what is on the phone before anything acts on it.
  useEffect(() => {
    if (!live) return;
    let active = true;
    void live.controller.refresh().then(() => {
      if (!active) return;
      live.markReady();
      setReadyQueue(live);
    });
    return () => {
      active = false;
    };
  }, [live]);

  const sessionReady = !isOfflineSession;
  useEffect(() => {
    if (live && ready && sessionReady) live.dispatch({ kind: "session_ready" });
  }, [live, ready, sessionReady]);

  useEffect(() => {
    if (live && ready) live.dispatch({ kind: "queue_changed", waiting: waitingCount });
  }, [live, ready, waitingCount]);

  const wasOnline = useRef(isOnline);
  useEffect(() => {
    if (live && isOnline && !wasOnline.current) live.dispatch({ kind: "reconnect" });
    wasOnline.current = isOnline;
  }, [live, isOnline]);

  useEffect(() => {
    if (!live) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") live.dispatch({ kind: "foreground" });
      else if (next === "background") live.dispatch({ kind: "background" });
    });
    return () => subscription.remove();
  }, [live]);

  useEffect(() => {
    if (!live) return;
    if (!shouldRetryLater({ lastEnd: state.lastEnd, online: isOnline, waiting: waitingCount })) return;
    const id = setInterval(() => live.dispatch({ kind: "retry_tick" }), RETRY_INTERVAL_MS);
    return () => clearInterval(id);
  }, [live, state.lastEnd, isOnline, waitingCount]);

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

  const value = useMemo<OfflineQueueValue>(() => {
    if (!controller) return INERT;
    return {
      ...state,
      enabled: true,
      waitingCount,
      save: controller.save,
      remove: controller.remove,
      clearForSignOut: controller.clearForSignOut,
      findRecentForCard: controller.findRecentForCard,
      findWaitingForCard: controller.findWaitingForCard,
      scanScreenOpened: controller.scanScreenOpened,
    };
  }, [controller, state, waitingCount]);

  return <OfflineQueueContext.Provider value={value}>{children}</OfflineQueueContext.Provider>;
}
