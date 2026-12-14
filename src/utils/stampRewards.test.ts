import { describe, expect, it } from "bun:test";
import { partwayRewardReached, pendingLine, rewardSlots } from "./stampRewards";

/** A ladder entry as the scan response sends it. */
function reward(threshold: number, name = `Reward at ${threshold}`) {
  return { id: `r${threshold}`, threshold, name, reached: false };
}

const HALF_OFF = reward(5, "50% off a drink");
const FREE_DRINK = reward(10, "Free drink");

describe("rewardSlots", () => {
  it("marks every reward stamp of a 10-stamp card with a reward at 5 and 10", () => {
    // Thresholds count stamps from 1; the grid draws dots from 0.
    expect(rewardSlots(10, [HALF_OFF, FREE_DRINK])).toEqual([4, 9]);
  });

  it("marks only the last stamp on a single-reward card", () => {
    expect(rewardSlots(10, [FREE_DRINK])).toEqual([9]);
  });

  it("still marks the last stamp when the API sent no ladder", () => {
    // An older API has no `rewards`; the card's own reward sits on its last stamp.
    expect(rewardSlots(10, undefined)).toEqual([9]);
    expect(rewardSlots(10, null)).toEqual([9]);
    expect(rewardSlots(10, [])).toEqual([9]);
  });

  it("marks up to three partway stamps plus the last", () => {
    expect(rewardSlots(12, [reward(3), reward(6), reward(9), reward(12)])).toEqual([2, 5, 8, 11]);
  });

  it("reads an unsorted ladder with a repeated threshold as one sorted list", () => {
    expect(rewardSlots(10, [FREE_DRINK, HALF_OFF, reward(5, "Duplicate")])).toEqual([4, 9]);
  });

  it("ignores a threshold the card cannot show", () => {
    // Past the last stamp, below the first, or not a whole stamp.
    expect(rewardSlots(10, [reward(0), reward(-2), reward(11), reward(3.5), reward(NaN)])).toEqual([9]);
  });

  it("returns nothing for a card with no stamps to draw", () => {
    expect(rewardSlots(0, [HALF_OFF])).toEqual([]);
    expect(rewardSlots(NaN, [HALF_OFF])).toEqual([]);
  });
});

describe("partwayRewardReached", () => {
  const ladder = [HALF_OFF, FREE_DRINK];
  const reached = (current: number, quantity: number, total = 10, rewards = ladder) =>
    partwayRewardReached({ rewards, current, quantity, total });

  it("names the partway reward the next stamp lands on", () => {
    expect(reached(4, 1)).toBe(HALF_OFF);
  });

  it("names it when a bigger quantity passes over it", () => {
    expect(reached(3, 2)).toBe(HALF_OFF);
    expect(reached(2, 4)).toBe(HALF_OFF);
  });

  it("says nothing before the stamp is reached", () => {
    expect(reached(3, 1)).toBeNull();
    expect(reached(0, 4)).toBeNull();
  });

  it("says nothing once the stamp is already behind the customer", () => {
    // They hold the reward from their last scan; this one does not earn it again.
    expect(reached(5, 1)).toBeNull();
    expect(reached(7, 2)).toBeNull();
  });

  it("does not report the card's own last reward", () => {
    // The last stamp is the "completes the card" line's to announce.
    expect(reached(9, 1)).toBeNull();
    expect(reached(5, 5)).toBeNull();
  });

  it("names the highest when a quantity reaches two", () => {
    const three = [reward(3, "Free sticker"), reward(5, "50% off a drink"), reward(10, "Free drink")];
    expect(reached(2, 4, 10, three)?.name).toBe("50% off a drink");
    expect(reached(0, 6, 10, three)?.name).toBe("50% off a drink");
  });

  it("says nothing on a single-reward card or without a ladder", () => {
    expect(reached(8, 1, 10, [FREE_DRINK])).toBeNull();
    expect(partwayRewardReached({ rewards: undefined, current: 4, quantity: 1, total: 10 })).toBeNull();
    expect(partwayRewardReached({ rewards: null, current: 4, quantity: 1, total: 10 })).toBeNull();
  });
});

describe("pendingLine", () => {
  const base = { inFlight: false, willCompleteCard: false, partwayReward: null };

  it("shows the quantity line when nothing special lands", () => {
    expect(pendingLine(base)).toEqual({ kind: "quantity" });
  });

  it("names the partway reward ahead of the quantity line", () => {
    expect(pendingLine({ ...base, partwayReward: HALF_OFF })).toEqual({
      kind: "partway",
      name: "50% off a drink",
    });
  });

  it("puts completing the card ahead of a partway reward", () => {
    expect(pendingLine({ ...base, willCompleteCard: true, partwayReward: HALF_OFF })).toEqual({
      kind: "completes",
    });
  });

  it("puts the in-flight hint ahead of everything", () => {
    expect(pendingLine({ inFlight: true, willCompleteCard: true, partwayReward: HALF_OFF })).toEqual({
      kind: "inFlight",
    });
  });
});
