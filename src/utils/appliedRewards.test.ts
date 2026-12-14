import { describe, expect, it } from "bun:test";
import { appliedRewardsView } from "./appliedRewards";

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
