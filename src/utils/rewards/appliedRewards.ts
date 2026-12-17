/**
 * What the success screen says about rewards the server redeemed during the
 * scan (a card that gives its rewards on the stamp): nothing, the one to hand
 * over, or the list.
 */

import type {
  AppliedReward,
  BankedReward,
  Customer,
  ProgramReward,
  RewardTiming,
  StampResponse,
} from "../../types/api";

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

type HeldList = readonly Pick<BankedReward, "reward_id">[] | null | undefined;

interface AcrossScanInput {
  /** Stamps on the card before the scan, and after it (the re-read customer). */
  from: number;
  to: number;
  /** The card's size before the scan and as the re-read customer reports it. */
  beforeTotal: number;
  afterTotal: number;
  /** When the card gives its rewards, as the re-read customer reports it. */
  timing: RewardTiming | undefined;
  /** The scan asked to save its rewards for next time, so it applied none. */
  keepRewards?: boolean;
  /** The re-read customer's ladder. */
  rewards: readonly ProgramReward[] | null | undefined;
  /** The rewards held before the scan, and on the re-read customer. */
  heldBefore: HeldList;
  held: HeldList;
}

function countHeld(list: readonly Pick<BankedReward, "reward_id">[], rewardId: string): number {
  return list.filter((reward) => reward.reward_id === rewardId).length;
}

/**
 * The rewards a scan applied, read off the card when the scan's own answer was
 * lost: on a card that gives its rewards on the stamp, every rung the stamps
 * moved across (the last one included) that the customer does not hold one more
 * of than before the scan (an extra one means its redemption failed, and the
 * held list shows it). No instance id is known here, so `id` repeats the ladder
 * id; only `name` is read.
 *
 * Anything it cannot place on one card (a card on the next visit, a scan that
 * asked to save its rewards, stamps that went backwards, a card that changed
 * size, a held list it was not sent) names nothing.
 */
export function appliedAcrossScan({
  from,
  to,
  beforeTotal,
  afterTotal,
  timing,
  keepRewards = false,
  rewards,
  heldBefore,
  held,
}: AcrossScanInput): AppliedReward[] {
  if (timing !== "on_stamp" || keepRewards) return [];
  if (!Array.isArray(rewards) || !Array.isArray(held) || !Array.isArray(heldBefore)) return [];
  if (beforeTotal !== afterTotal || to <= from) return [];
  return rewards
    .filter(
      (rung) =>
        rung.threshold > from &&
        rung.threshold <= to &&
        countHeld(held, rung.id) <= countHeld(heldBefore, rung.id)
    )
    .sort((a, b) => a.threshold - b.threshold)
    .map((rung) => ({ id: rung.id, reward_id: rung.id, name: rung.name }));
}

/**
 * A reconciled stamp success plus the rewards the scan applied, read off the
 * re-read customer: `card` holds the stamps before the scan, the card's size
 * before and after it, what the customer held before it, and whether the scan
 * asked to save its rewards.
 */
export function withAppliedAcrossScan(
  response: StampResponse,
  fresh: Customer,
  card: {
    from: number;
    beforeTotal: number;
    afterTotal: number;
    heldBefore: HeldList;
    keepRewards?: boolean;
  }
): StampResponse {
  return {
    ...response,
    applied_rewards: appliedAcrossScan({
      ...card,
      to: fresh.stamps,
      timing: fresh.program?.reward_timing,
      rewards: fresh.program?.rewards,
      held: fresh.program?.banked_rewards,
    }),
  };
}
