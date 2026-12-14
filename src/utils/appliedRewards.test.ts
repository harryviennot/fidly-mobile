import { describe, expect, it } from "bun:test";
import { appliedAcrossScan, appliedRewardsView } from "./appliedRewards";
import type { BankedReward, ProgramReward } from "../types/api";
import { bankedReward } from "./testFixtures";

/** An applied reward as the stamp response sends it. */
function applied(name: string, n = 1) {
  return { id: `cr${n}`, reward_id: `r${n}`, name };
}

describe("appliedRewardsView", () => {
  it("shows nothing when the scan applied nothing", () => {
    expect(appliedRewardsView([])).toEqual({ kind: "none" });
  });

  it("shows nothing when an older backend sent no field at all", () => {
    expect(appliedRewardsView(undefined)).toEqual({ kind: "none" });
    expect(appliedRewardsView(null)).toEqual({ kind: "none" });
  });

  it("names the one reward to hand over", () => {
    expect(appliedRewardsView([applied("50% off a drink")])).toEqual({
      kind: "one",
      name: "50% off a drink",
    });
  });

  it("lists every reward, in the order the server applied them", () => {
    expect(appliedRewardsView([applied("50% off a drink", 1), applied("Free cookie", 2)])).toEqual({
      kind: "many",
      names: ["50% off a drink", "Free cookie"],
    });
  });

  it("lists two rewards of the same name twice rather than collapsing them", () => {
    // Two instances were redeemed; the employee hands over two.
    expect(appliedRewardsView([applied("Free cookie", 1), applied("Free cookie", 2)])).toEqual({
      kind: "many",
      names: ["Free cookie", "Free cookie"],
    });
  });
});

/** A ladder entry as the customer snapshot sends it. */
function rung(threshold: number, use?: ProgramReward["use"], name = `Reward at ${threshold}`): ProgramReward {
  return { id: `r${threshold}`, threshold, name, reached: false, ...(use ? { use } : {}) };
}

/** The reward of that rung, still on the card (its redemption failed). */
function heldFrom(threshold: number): BankedReward {
  return bankedReward({ id: `cr${threshold}`, reward_id: `r${threshold}` });
}

describe("appliedAcrossScan", () => {
  // A scan that timed out and then turned out to have landed has no response to
  // read "applied_rewards" from, so the employee is told from the card: the
  // stamps the scan moved across a "use now" rung, with nothing left held for it.

  const HALF_OFF = rung(5, "now", "50% off a drink");
  const FREE_COOKIE = rung(3, "now", "Free cookie");
  const across = (over: Partial<Parameters<typeof appliedAcrossScan>[0]> = {}) =>
    appliedAcrossScan({
      from: 4,
      to: 5,
      beforeTotal: 10,
      afterTotal: 10,
      rewards: [HALF_OFF, rung(10)],
      held: [],
      ...over,
    });

  it("names a use-now reward the scan reached, when nothing is held for it", () => {
    expect(across()).toEqual([{ id: "r5", reward_id: "r5", name: "50% off a drink" }]);
  });

  it("names every use-now reward a multi-stamp scan passed over, lowest first", () => {
    expect(across({ from: 2, to: 6, rewards: [FREE_COOKIE, HALF_OFF, rung(10)] })).toEqual([
      { id: "r3", reward_id: "r3", name: "Free cookie" },
      { id: "r5", reward_id: "r5", name: "50% off a drink" },
    ]);
  });

  it("says nothing for a reward still held: its redemption failed, so the list shows it", () => {
    expect(across({ held: [heldFrom(5)] })).toEqual([]);
  });

  it("names only the reward that was applied when the other one is held", () => {
    expect(
      across({ from: 2, to: 6, rewards: [FREE_COOKIE, HALF_OFF, rung(10)], held: [heldFrom(5)] })
    ).toEqual([{ id: "r3", reward_id: "r3", name: "Free cookie" }]);
  });

  it.each([
    ["a keep rung", [rung(5, "keep", "50% off a drink"), rung(10)]],
    ["a days rung", [rung(5, "days", "50% off a drink"), rung(10)]],
    ["a rung with no use (an older backend)", [rung(5), rung(10)]],
    ["no ladder", undefined],
  ])("says nothing for %s", (_label, rewards) => {
    expect(across({ rewards })).toEqual([]);
  });

  it.each([
    ["stopped short of the rung", { from: 2, to: 4 }],
    ["already past the rung", { from: 5, to: 6 }],
    ["moved backwards (the card wrapped)", { from: 8, to: 1 }],
    ["did not move", { from: 4, to: 4 }],
  ])("says nothing when the scan %s", (_label, over) => {
    expect(across(over)).toEqual([]);
  });

  it("counts landing exactly on the rung as reaching it", () => {
    expect(across({ from: 4, to: 5 })).toHaveLength(1);
  });

  it("ignores the card's own last stamp: its reward is redeemed by hand", () => {
    expect(across({ from: 9, to: 10, rewards: [rung(10, "now", "Free coffee")] })).toEqual([]);
  });

  it("says nothing when the card changed size under the scan (a level move)", () => {
    expect(across({ afterTotal: 8 })).toEqual([]);
  });

  it("says nothing when the held list is unknown, rather than guess a reward was applied", () => {
    expect(across({ held: undefined })).toEqual([]);
    expect(across({ held: null })).toEqual([]);
  });
});
