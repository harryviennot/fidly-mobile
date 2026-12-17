/**
 * What a stamp success screen says about the reward the scan banked: nothing,
 * the card's own reward (the scan completed the card), or the partway rewards
 * the stamps passed over.
 */

import type { ProgramReward } from "../../types/api";

export type BankedOnScan =
  | { kind: "none" }
  | { kind: "completed" }
  | { kind: "partway"; names: string[] };

interface BankedOnScanInput {
  /** Stamps and held rewards before the scan, and as the scan's answer reports them. */
  stampsBefore: number;
  rewardsBefore: number;
  stampsAfter: number;
  rewardsAfter: number;
  /** Stamps the scan credited. */
  added: number;
  /** The card's last stamp. */
  total: number;
  ladder: readonly Pick<ProgramReward, "threshold" | "name">[] | null | undefined;
}

/**
 * A reward the customer holds now that they did not hold before the scan was
 * banked by it; one the scan handed over on the spot nets out and is not
 * counted. Passing the card's last stamp (or wrapping past it, which a stacking
 * card does) makes it the card's own reward, anything else a partway one, named
 * from the rungs the stamps moved across.
 */
export function bankedOnScan({
  stampsBefore,
  rewardsBefore,
  stampsAfter,
  rewardsAfter,
  added,
  total,
  ladder,
}: BankedOnScanInput): BankedOnScan {
  if (rewardsAfter <= rewardsBefore) return { kind: "none" };
  if (stampsBefore + added >= total || stampsAfter < stampsBefore) return { kind: "completed" };
  const names = (ladder ?? [])
    .filter((rung) => rung.threshold > stampsBefore && rung.threshold <= stampsBefore + added)
    .sort((a, b) => a.threshold - b.threshold)
    .map((rung) => rung.name);
  return { kind: "partway", names };
}
