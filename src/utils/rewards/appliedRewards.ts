/**
 * What the success screen says about rewards the server redeemed during the
 * scan ("use now" rewards): nothing, the one to hand over, or the list.
 */

import type { AppliedReward, BankedReward, Customer, ProgramReward, StampResponse } from "../../types/api";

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

interface AcrossScanInput {
  /** Stamps on the card before the scan, and after it (the re-read customer). */
  from: number;
  to: number;
  /** The card's size before the scan and as the re-read customer reports it. */
  beforeTotal: number;
  afterTotal: number;
  /** The re-read customer's ladder and held rewards. */
  rewards: readonly ProgramReward[] | null | undefined;
  held: readonly Pick<BankedReward, "reward_id">[] | null | undefined;
}

/**
 * The "use now" rewards a scan applied, read off the card when the scan's own
 * answer was lost: every partway "now" entry the stamps moved across that the
 * customer does not hold (a held one means its redemption failed, and the held
 * list shows it). No instance id is known here, so `id` repeats the ladder id;
 * only `name` is read.
 *
 * Anything it cannot place on one card (stamps that went backwards, a card that
 * changed size, a held list it was not sent) names nothing.
 */
export function appliedAcrossScan({
  from,
  to,
  beforeTotal,
  afterTotal,
  rewards,
  held,
}: AcrossScanInput): AppliedReward[] {
  if (!Array.isArray(rewards) || !Array.isArray(held)) return [];
  if (beforeTotal !== afterTotal || to <= from) return [];
  return rewards
    .filter(
      (rung) =>
        rung.use === "now" &&
        rung.threshold > from &&
        rung.threshold <= to &&
        rung.threshold < afterTotal &&
        !held.some((reward) => reward.reward_id === rung.id)
    )
    .sort((a, b) => a.threshold - b.threshold)
    .map((rung) => ({ id: rung.id, reward_id: rung.id, name: rung.name }));
}

/**
 * A reconciled stamp success plus the "use now" rewards the scan applied, read
 * off the re-read customer: `card` holds the stamps before the scan and the
 * card's size before and after it.
 */
export function withAppliedAcrossScan(
  response: StampResponse,
  fresh: Customer,
  card: { from: number; beforeTotal: number; afterTotal: number }
): StampResponse {
  return {
    ...response,
    applied_rewards: appliedAcrossScan({
      ...card,
      to: fresh.stamps,
      rewards: fresh.program?.rewards,
      held: fresh.program?.banked_rewards,
    }),
  };
}
