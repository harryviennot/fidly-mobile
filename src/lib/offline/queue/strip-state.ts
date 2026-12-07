import type { DrainProgress } from "../send/drain";

export interface StripInput {
  online: boolean;
  /** Scans saved on this phone and not yet sent. */
  waiting: number;
  /** Scans the server refused for good, still on the list to be seen. */
  notAdded: number;
  /** Set while a send run is going. */
  progress: DrainProgress | null;
  /** Count of scans a run just finished sending, until the strip folds away. */
  sentFlash: number | null;
  /** Whether this phone saves scans made offline (the owner's switches allow it). Absent means yes. */
  canSave?: boolean;
}

export type StripState =
  | { kind: "hidden" }
  | { kind: "offline"; waiting: number }
  | { kind: "waiting"; waiting: number }
  | { kind: "sending"; remaining: number; /** 0 to 1: how much of this run is done. */ fill: number }
  | { kind: "not_added"; notAdded: number }
  | { kind: "sent"; count: number };

/**
 * What the status strip shows, one state at a time.
 *
 * Sending and the sent count come first because they are happening now. With no
 * connection nothing can move, so offline outranks the rest. A scan the server
 * refused needs a person to look at it, so it outranks scans that are merely
 * waiting.
 */
export function stripState(input: StripInput): StripState {
  const { progress } = input;
  if (progress) {
    const done = progress.sent + progress.notAdded;
    const fill = progress.total > 0 ? Math.min(1, Math.max(0, done / progress.total)) : 0;
    return { kind: "sending", remaining: progress.remaining, fill };
  }
  if (input.sentFlash !== null) return { kind: "sent", count: input.sentFlash };
  // Offline says scans are saved, which is only true while saving is allowed or some already wait.
  if (!input.online && (input.canSave !== false || input.waiting > 0)) {
    return { kind: "offline", waiting: input.waiting };
  }
  if (input.notAdded > 0) return { kind: "not_added", notAdded: input.notAdded };
  if (input.waiting > 0) return { kind: "waiting", waiting: input.waiting };
  return { kind: "hidden" };
}

/** Whether tapping the strip has scans to list: waiting ones, or ones that were not added. */
export function stripCanOpen(counts: { waiting: number; notAdded: number }): boolean {
  return counts.waiting + counts.notAdded > 0;
}
