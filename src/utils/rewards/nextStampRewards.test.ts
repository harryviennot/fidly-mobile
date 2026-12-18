import { describe, expect, it } from "bun:test";
import { nextStampRewardsView } from "./nextStampRewards";
import type { NextStampReward, ProgramSnapshot } from "../../types/api";

/** The part of the customer snapshot the notice reads. */
type Program = Pick<ProgramSnapshot, "reward_timing" | "next_stamp_rewards">;

const HALF_OFF: NextStampReward = { reward_id: "r5", name: "50% off a drink" };
const COOKIE: NextStampReward = { reward_id: "r5b", name: "Free cookie" };

/** A card on "on_stamp" whose next stamp carries a reward. */
function program(over: Partial<Program> = {}): Program {
  return { reward_timing: "on_stamp", next_stamp_rewards: [HALF_OFF], ...over };
}

describe("nextStampRewardsView", () => {
  it("offers the reward the next stamp comes with, before anything is charged", () => {
    expect(nextStampRewardsView(program(), false)).toEqual({
      kind: "offered",
      names: ["50% off a drink"],
    });
  });

  it("lists every reward the visit comes with, in the order the server sent them", () => {
    expect(nextStampRewardsView(program({ next_stamp_rewards: [HALF_OFF, COOKIE] }), false)).toEqual({
      kind: "offered",
      names: ["50% off a drink", "Free cookie"],
    });
  });

  it("shows the same rewards as saved once the employee chose to save them", () => {
    expect(nextStampRewardsView(program({ next_stamp_rewards: [HALF_OFF, COOKIE] }), true)).toEqual({
      kind: "kept",
      names: ["50% off a drink", "Free cookie"],
    });
  });

  it.each<[string, Program | null | undefined]>([
    ["the customer has no program snapshot", undefined],
    ["the snapshot is null", null],
    ["an older backend sent neither field", {}],
    ["an older backend sent no timing, whatever the list says", { next_stamp_rewards: [HALF_OFF] }],
    ["the card gives rewards on the next visit", program({ reward_timing: "next_visit" })],
    ["the next stamp carries no reward", program({ next_stamp_rewards: [] })],
    ["the list is absent", program({ next_stamp_rewards: undefined })],
  ])("shows nothing when %s", (_label, snapshot) => {
    expect(nextStampRewardsView(snapshot, false)).toEqual({ kind: "none" });
  });

  it.each<[string, Program]>([
    ["next_visit", program({ reward_timing: "next_visit" })],
    ["a card with no reward on its next stamp", program({ next_stamp_rewards: [] })],
    ["an older backend", {}],
  ])("never reads as saved on %s, so keep_rewards is not sent for nothing", (_label, snapshot) => {
    expect(nextStampRewardsView(snapshot, true)).toEqual({ kind: "none" });
  });
});
