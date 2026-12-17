import { describe, expect, it } from "bun:test";
import { bankedOnScan } from "./bankedOnScan";
import type { ProgramReward } from "../../types/api";

const rung = (threshold: number, name: string, use?: ProgramReward["use"]): ProgramReward => ({
  id: `r${threshold}`,
  threshold,
  name,
  reached: false,
  ...(use ? { use } : {}),
});

const HALF_OFF = rung(5, "50% off a drink", "keep");
const COOKIE = rung(3, "Free cookie");
const FREE_DRINK = rung(10, "Free drink");

/** A 10-stamp card that stacks, with a reward at 5 and one on the last stamp. */
function scan(over: Partial<Parameters<typeof bankedOnScan>[0]> = {}) {
  return bankedOnScan({
    stampsBefore: 4,
    stampsAfter: 5,
    rewardsBefore: 0,
    rewardsAfter: 1,
    added: 1,
    total: 10,
    ladder: [HALF_OFF, FREE_DRINK],
    ...over,
  });
}

describe("bankedOnScan", () => {
  // What a stamp success screen says about the reward the scan banked: nothing,
  // the card's own reward (the card was completed), or the partway rewards the
  // stamps passed over.

  it("names the partway reward a scan banked, whatever its use says", () => {
    expect(scan()).toEqual({ kind: "partway", names: ["50% off a drink"] });
    expect(scan({ ladder: [rung(5, "50% off a drink", "days"), FREE_DRINK] })).toEqual({
      kind: "partway",
      names: ["50% off a drink"],
    });
    expect(scan({ ladder: [rung(5, "50% off a drink"), FREE_DRINK] })).toEqual({
      kind: "partway",
      names: ["50% off a drink"],
    });
  });

  it("names every partway reward a multi-stamp scan passed over, lowest first", () => {
    expect(
      scan({ stampsBefore: 2, stampsAfter: 6, added: 4, rewardsAfter: 2, ladder: [HALF_OFF, COOKIE, FREE_DRINK] })
    ).toEqual({ kind: "partway", names: ["Free cookie", "50% off a drink"] });
  });

  it("counts a reward the customer already held: only a new one is banked", () => {
    expect(scan({ rewardsBefore: 1, rewardsAfter: 2 })).toEqual({
      kind: "partway",
      names: ["50% off a drink"],
    });
  });

  it("reads a scan that completed a stacking card as the card's own reward, not a partway one", () => {
    // 9 -> 10 restarts the card at 0 with the reward banked.
    expect(scan({ stampsBefore: 9, stampsAfter: 0, added: 1 })).toEqual({ kind: "completed" });
  });

  it("reads a scan that wrapped the card past its last stamp as completed", () => {
    expect(scan({ stampsBefore: 8, stampsAfter: 1, added: 3 })).toEqual({ kind: "completed" });
  });

  it("reads a backwards move as completed even when the answer carries no stamp count", () => {
    expect(scan({ stampsBefore: 9, stampsAfter: 0, added: 0 })).toEqual({ kind: "completed" });
  });

  it("says nothing when the reward was handed over on the scan (nothing new is held)", () => {
    // On a card that gives its rewards on the stamp, the scan banks and redeems.
    expect(scan({ rewardsAfter: 0 })).toEqual({ kind: "none" });
    expect(scan({ stampsBefore: 9, stampsAfter: 0, rewardsAfter: 0 })).toEqual({ kind: "none" });
  });

  it("says nothing for a plain stamp that earned nothing", () => {
    expect(scan({ stampsBefore: 1, stampsAfter: 2, rewardsAfter: 0, ladder: [HALF_OFF, FREE_DRINK] })).toEqual({
      kind: "none",
    });
  });

  it("still reports a banked reward when the ladder is unknown, with no names to give", () => {
    expect(scan({ ladder: undefined })).toEqual({ kind: "partway", names: [] });
    expect(scan({ ladder: null })).toEqual({ kind: "partway", names: [] });
  });
});
