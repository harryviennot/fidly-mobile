import { describe, expect, it } from "bun:test";
import { appliedAcrossScan, appliedRewardsView, withAppliedAcrossScan } from "./appliedRewards";
import type { BankedReward, Customer, ProgramReward, ProgramSnapshot, StampResponse } from "../../types/api";
import { bankedReward } from "../testFixtures";

/** An applied reward as the stamp response sends it. */
function applied(name: string, n = 1) {
  return { id: `cr${n}`, reward_id: `r${n}`, name };
}

describe("appliedRewardsView", () => {
  it.each([
    ["the scan applied nothing", []],
    ["an older backend sent no field", undefined],
    ["the field is null", null],
  ])("shows nothing when %s", (_label, applied) => {
    expect(appliedRewardsView(applied)).toEqual({ kind: "none" });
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

/** The reward of that rung, held on the card. */
function heldFrom(threshold: number, n = 1): BankedReward {
  return bankedReward({ id: `cr${threshold}-${n}`, reward_id: `r${threshold}` });
}

describe("appliedAcrossScan", () => {
  // A scan that timed out and then turned out to have landed has no response to
  // read "applied_rewards" from, so the employee is told from the card: on a card
  // that gives each reward on its stamp, every rung the stamps moved across, with
  // nothing new held for it.

  const HALF_OFF = rung(5, "keep", "50% off a drink");
  const FREE_COOKIE = rung(3, "keep", "Free cookie");
  const FREE_COFFEE = rung(10, undefined, "Free coffee");
  const across = (over: Partial<Parameters<typeof appliedAcrossScan>[0]> = {}) =>
    appliedAcrossScan({
      from: 4,
      to: 5,
      beforeTotal: 10,
      afterTotal: 10,
      timing: "on_stamp",
      rewards: [HALF_OFF, FREE_COFFEE],
      heldBefore: [],
      held: [],
      ...over,
    });

  it("names the reward the scan reached, when nothing new is held for it", () => {
    expect(across()).toEqual([{ id: "r5", reward_id: "r5", name: "50% off a drink" }]);
  });

  it("names every reward a multi-stamp scan passed over, lowest first", () => {
    expect(across({ from: 2, to: 6, rewards: [FREE_COOKIE, HALF_OFF, FREE_COFFEE] })).toEqual([
      { id: "r3", reward_id: "r3", name: "Free cookie" },
      { id: "r5", reward_id: "r5", name: "50% off a drink" },
    ]);
  });

  it("names the card's own last reward too, not only the ones partway", () => {
    expect(across({ from: 9, to: 10 })).toEqual([{ id: "r10", reward_id: "r10", name: "Free coffee" }]);
  });

  it.each([
    ["a keep rung", [rung(5, "keep", "50% off a drink"), FREE_COFFEE]],
    ["a days rung", [rung(5, "days", "50% off a drink"), FREE_COFFEE]],
    ["a rung with no use", [rung(5, undefined, "50% off a drink"), FREE_COFFEE]],
  ])("names %s: its use only says how long a saved reward stays valid", (_label, rewards) => {
    expect(across({ rewards })).toEqual([{ id: "r5", reward_id: "r5", name: "50% off a drink" }]);
  });

  it("says nothing for a reward whose redemption failed: it is held now, and the list shows it", () => {
    expect(across({ held: [heldFrom(5)] })).toEqual([]);
  });

  it("names only the reward that was applied when the other one stayed held", () => {
    expect(
      across({ from: 2, to: 6, rewards: [FREE_COOKIE, HALF_OFF, FREE_COFFEE], held: [heldFrom(5)] })
    ).toEqual([{ id: "r3", reward_id: "r3", name: "Free cookie" }]);
  });

  it("still names a reward when the customer already held one of the same kind", () => {
    // A reward saved last time round sits in the list before and after the scan:
    // it is not the one this scan banked.
    expect(across({ heldBefore: [heldFrom(5)], held: [heldFrom(5)] })).toEqual([
      { id: "r5", reward_id: "r5", name: "50% off a drink" },
    ]);
  });

  it("says nothing when the customer holds one more of that reward than before the scan", () => {
    expect(across({ heldBefore: [heldFrom(5, 1)], held: [heldFrom(5, 1), heldFrom(5, 2)] })).toEqual([]);
  });

  it.each([
    ["the card gives rewards on the next visit", "next_visit" as const],
    ["an older backend sent no timing", undefined],
  ])("says nothing when %s", (_label, timing) => {
    expect(across({ timing })).toEqual([]);
  });

  it("says nothing when the employee chose to save the reward for next time", () => {
    expect(across({ keepRewards: true })).toEqual([]);
  });

  it("says nothing without a ladder", () => {
    expect(across({ rewards: undefined })).toEqual([]);
  });

  it.each([
    ["stopped short of the rung", { from: 2, to: 4 }],
    ["already past the rung", { from: 5, to: 6 }],
    ["moved backwards (the card wrapped)", { from: 8, to: 1 }],
    ["did not move", { from: 4, to: 4 }],
  ])("says nothing when the scan %s", (_label, over) => {
    expect(across(over)).toEqual([]);
  });

  it("says nothing when the card changed size under the scan (a level move)", () => {
    expect(across({ afterTotal: 8 })).toEqual([]);
  });

  it("says nothing when either held list is unknown, rather than guess a reward was applied", () => {
    expect(across({ held: undefined })).toEqual([]);
    expect(across({ held: null })).toEqual([]);
    expect(across({ heldBefore: undefined })).toEqual([]);
    expect(across({ heldBefore: null })).toEqual([]);
  });
});

describe("withAppliedAcrossScan", () => {
  // The re-read customer carries the timing and the held list the verdict reads.
  const response: StampResponse = { customer_id: "c1", name: "Ana", stamps: 5, message: "ok" };
  const fresh = (program: Partial<ProgramSnapshot> = {}): Customer =>
    ({
      id: "c1",
      business_id: "b1",
      name: "Ana",
      email: "",
      stamps: 5,
      program: {
        reward_timing: "on_stamp",
        rewards: [rung(5, "keep", "50% off a drink"), rung(10)],
        banked_rewards: [],
        ...program,
      } as ProgramSnapshot,
    }) as Customer;
  const card = { from: 4, beforeTotal: 10, afterTotal: 10, heldBefore: [] as BankedReward[] };

  it("fills applied_rewards from the card the scan moved across", () => {
    expect(withAppliedAcrossScan(response, fresh(), card).applied_rewards).toEqual([
      { id: "r5", reward_id: "r5", name: "50% off a drink" },
    ]);
  });

  it("fills nothing for a customer the backend reports on next_visit", () => {
    expect(withAppliedAcrossScan(response, fresh({ reward_timing: "next_visit" }), card).applied_rewards).toEqual([]);
  });

  it("fills nothing for a legacy customer with no timing", () => {
    expect(withAppliedAcrossScan(response, fresh({ reward_timing: undefined }), card).applied_rewards).toEqual([]);
  });

  it("fills nothing when the scan carried keep_rewards", () => {
    expect(withAppliedAcrossScan(response, fresh(), { ...card, keepRewards: true }).applied_rewards).toEqual([]);
  });
});
