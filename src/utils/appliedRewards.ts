/**
 * What the success screen says about rewards the server redeemed during the
 * scan ("use now" rewards): nothing, the one to hand over, or the list.
 */

import type { AppliedReward } from "../types/api";

export type AppliedRewardsView =
  | { kind: "none" }
  | { kind: "one"; name: string }
  | { kind: "many"; names: string[] };

/** Absent (older backend) and empty both read as nothing applied. */
export function appliedRewardsView(
  applied: readonly Pick<AppliedReward, "name">[] | null | undefined
): AppliedRewardsView {
  if (!Array.isArray(applied) || applied.length === 0) return { kind: "none" };
  const names = applied.map((reward) => reward.name);
  return names.length === 1 ? { kind: "one", name: names[0] } : { kind: "many", names };
}
