/**
 * What the stamp screen says, before anything is charged, about the rewards the
 * next stamp comes with: nothing, the rewards on offer, or the rewards the
 * employee chose to save for the next visit.
 */

import type { ProgramSnapshot } from "../../types/api";

export type NextStampRewardsView =
  | { kind: "none" }
  | { kind: "offered"; names: string[] }
  | { kind: "kept"; names: string[] };

/**
 * Only a card that gives its rewards on the stamp announces them. A payload
 * that names no timing (an older backend) is a card that gives them on the next
 * visit, so it says nothing whatever else it carries. `saved` is the employee's
 * choice, and it only reads as saved while there is something to save, so a
 * stale choice never rides along on a stamp that has no reward.
 */
export function nextStampRewardsView(
  program: Pick<ProgramSnapshot, "reward_timing" | "next_stamp_rewards"> | null | undefined,
  saved: boolean
): NextStampRewardsView {
  if (program?.reward_timing !== "on_stamp") return { kind: "none" };
  const names = (program.next_stamp_rewards ?? []).map((reward) => reward.name);
  if (names.length === 0) return { kind: "none" };
  return { kind: saved ? "kept" : "offered", names };
}
