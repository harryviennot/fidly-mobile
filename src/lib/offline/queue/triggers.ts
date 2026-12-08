/**
 * What the offline queue does when something happens, as a pure mapping from an
 * event to actions. The provider turns app events (reconnect, foreground,
 * background, timers, the queue changing) into these events and carries the
 * actions out; nothing about the rules lives in React.
 */

import type { DrainEnd } from "../send/drain";

export type QueueEvent =
  /** The employee has a real session and the queue has been read. */
  | { kind: "session_ready" }
  | { kind: "reconnect" }
  | { kind: "foreground" }
  | { kind: "background" }
  /** The two-minute timer, running only while `shouldRetryLater` holds. */
  | { kind: "retry_tick" }
  | { kind: "queue_changed"; waiting: number }
  | { kind: "queue_emptied" };

export type QueueAction =
  | { kind: "run" }
  | { kind: "refresh" }
  | { kind: "reschedule_reminders" }
  | { kind: "cancel_reminders" }
  | { kind: "sync_task"; hasWaiting: boolean };

export interface TriggerContext {
  online: boolean;
  /** The queue has been read from the phone at least once. */
  ready: boolean;
}

export function actionsFor(event: QueueEvent, context: TriggerContext): QueueAction[] {
  switch (event.kind) {
    case "session_ready":
    case "reconnect":
    case "foreground":
      return [{ kind: "run" }];
    case "retry_tick":
      return context.online ? [{ kind: "run" }] : [];
    // The reminders are planned from the list, so the list is read first.
    case "background":
      return [{ kind: "refresh" }, { kind: "reschedule_reminders" }];
    // Until the queue is read, "nothing waiting" would unregister a task that scans need.
    case "queue_changed":
      return context.ready ? [{ kind: "sync_task", hasWaiting: event.waiting > 0 }] : [];
    case "queue_emptied":
      return [{ kind: "cancel_reminders" }, { kind: "sync_task", hasWaiting: false }];
  }
}

/**
 * Whether the provider should keep a two-minute timer running that tries to send
 * again: scans wait, the phone looks online, and the last run ended on a server
 * problem or could not reach the server at all. In the second case no reconnect
 * event is coming (the connection never dropped as far as the phone knows), so
 * the timer is the only thing that retries.
 */
export function shouldRetryLater(input: { lastEnd: DrainEnd | null; online: boolean; waiting: number }): boolean {
  return (input.lastEnd === "retry_later" || input.lastEnd === "offline") && input.online && input.waiting > 0;
}

export interface QueueEffects {
  run: () => Promise<unknown>;
  refresh: () => Promise<unknown>;
  rescheduleReminders: () => Promise<unknown>;
  cancelReminders: () => Promise<unknown>;
  syncTask: (hasWaiting: boolean) => Promise<unknown>;
}

/** Carries the actions out in order, each one finishing first. One failing does not stop the rest. */
export async function performActions(actions: QueueAction[], effects: QueueEffects): Promise<void> {
  for (const action of actions) {
    try {
      switch (action.kind) {
        case "run":
          await effects.run();
          break;
        case "refresh":
          await effects.refresh();
          break;
        case "reschedule_reminders":
          await effects.rescheduleReminders();
          break;
        case "cancel_reminders":
          await effects.cancelReminders();
          break;
        case "sync_task":
          await effects.syncTask(action.hasWaiting);
          break;
      }
    } catch (error) {
      console.warn("[offline] a queue action failed:", action.kind, error instanceof Error ? error.message : error);
    }
  }
}
