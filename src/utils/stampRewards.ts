/**
 * Which stamps of a card give a reward, and what the line under the grid says
 * while stamps are being added.
 *
 * The ladder (`customer.program.rewards`) lists a reward per threshold, the
 * last one on the card's final stamp. A single-reward card has one entry, and an
 * older API sends none: the final stamp carries the reward either way.
 */

import type { ProgramReward } from "../types/api";

type Ladder = readonly Pick<ProgramReward, "threshold">[] | null | undefined;

/** A threshold the card can show: a whole stamp from 1 to the card's last. */
function isStampOnCard(threshold: number, total: number): boolean {
  return Number.isInteger(threshold) && threshold >= 1 && threshold <= total;
}

/**
 * The 0-based grid slots whose stamp gives a reward, ascending and unique.
 * Thresholds count stamps from 1, so a reward at stamp 5 sits in slot 4.
 */
export function rewardSlots(total: number, rewards: Ladder): number[] {
  if (!Number.isInteger(total) || total < 1) return [];
  const slots = new Set<number>([total - 1]);
  for (const { threshold } of rewards ?? []) {
    if (isStampOnCard(threshold, total)) slots.add(threshold - 1);
  }
  return [...slots].sort((a, b) => a - b);
}

interface PartwayInput<R extends Pick<ProgramReward, "threshold">> {
  rewards: readonly R[] | null | undefined;
  /** Stamps on the card now. */
  current: number;
  /** Stamps this scan would add. */
  quantity: number;
  /** The card's last stamp. */
  total: number;
}

/**
 * The reward before the last stamp that adding `quantity` stamps reaches, or
 * null. The highest one when several are passed over; the last stamp's own
 * reward is the "completes the card" line's to announce.
 */
export function partwayRewardReached<R extends Pick<ProgramReward, "threshold">>({
  rewards,
  current,
  quantity,
  total,
}: PartwayInput<R>): R | null {
  let best: R | null = null;
  for (const reward of rewards ?? []) {
    const { threshold } = reward;
    if (!isStampOnCard(threshold, total) || threshold >= total) continue;
    if (threshold <= current || threshold > current + quantity) continue;
    if (best === null || threshold > best.threshold) best = reward;
  }
  return best;
}

export type PendingLine =
  | { kind: "inFlight" }
  | { kind: "completes" }
  | { kind: "partway"; name: string }
  | { kind: "quantity" };

interface PendingLineInput {
  /** A request is under way: its hint owns the slot. */
  inFlight: boolean;
  willCompleteCard: boolean;
  /** What `partwayRewardReached` found for the quantity on screen. */
  partwayReward: Pick<ProgramReward, "name"> | null;
}

/** What the one-line slot under the grid says: in-flight, completes the card, partway reward, then the quantity. */
export function pendingLine({ inFlight, willCompleteCard, partwayReward }: PendingLineInput): PendingLine {
  if (inFlight) return { kind: "inFlight" };
  if (willCompleteCard) return { kind: "completes" };
  if (partwayReward) return { kind: "partway", name: partwayReward.name };
  return { kind: "quantity" };
}
