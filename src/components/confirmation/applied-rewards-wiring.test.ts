/**
 * The "give it now" confirmation must be wired to the stamp response, and the
 * success screen must never leave on its own while it shows.
 *
 * `appliedRewardsView` is pure and tested on its own
 * (src/utils/rewards/appliedRewards.test.ts), but StampFlow is React Native and
 * Bun cannot mount it, so the wiring is pinned against the source, each check
 * scoped to the construct it names, the way scan-flow-invariants.test.ts does.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blockAfter, callArguments } from "../../test-utils/sourceGuards";

const HERE = import.meta.dir;
const STAMP_FLOW = readFileSync(join(HERE, "StampFlow.tsx"), "utf8");
const ROUTE = readFileSync(join(HERE, "../../app/(protected)/stamp/[id].tsx"), "utf8");

// The branch that draws a stamp success: after `if (success && !redeemSuccess)`
// and before the full-card / entry states.
const STAMP_SUCCESS = (() => {
  const from = STAMP_FLOW.indexOf("if (success && !redeemSuccess)");
  const to = STAMP_FLOW.indexOf("const blockingCap", from);
  if (from === -1 || to === -1) throw new Error("the stamp success branch moved");
  return STAMP_FLOW.slice(from, to);
})();

describe("the give-it-now confirmation", () => {
  test("is drawn on the stamp success screen from the stamp response", () => {
    expect(STAMP_SUCCESS).toMatch(/appliedRewardsView\([^)]*applied_rewards/);
    expect(STAMP_SUCCESS).toContain("<AppliedRewardsBanner");
  });

  test("is not drawn on the held-reward redemption screen", () => {
    const redeemSuccess = blockAfter(STAMP_FLOW, "if (redeemSuccess && success)");
    expect(redeemSuccess).not.toContain("AppliedRewardsBanner");
  });
});

describe("a scan that timed out and then turned out to have landed", () => {
  // No response to read, so the confirmation is rebuilt from the re-read card.
  test("fills applied_rewards from the card the scan moved across", () => {
    const addFailure = blockAfter(STAMP_FLOW, "async function handleAddFailure");
    const credited = blockAfter(addFailure, 'if (verdict === "credited" && fresh) {');
    expect(credited).toContain("AppliedAcrossScan(");
  });
});

describe("the success screen never leaves on its own", () => {
  // There is no auto-dismiss, and a confirmation that says "hand it over now"
  // must not get one: the only way off is a press the employee makes.
  test("no timer in StampFlow or its route navigates or clears the result", () => {
    for (const source of [STAMP_FLOW, ROUTE]) {
      for (const args of callArguments(source, "setTimeout")) {
        expect(args).not.toMatch(/router|handleDone|handleGoHome|setSuccess|setCustomer/);
      }
    }
  });

  test("no effect in StampFlow navigates", () => {
    for (const args of callArguments(STAMP_FLOW, "useEffect")) {
      expect(args).not.toMatch(/router|handleDone|handleGoHome/);
    }
  });

  test("the only navigation is the two press handlers", () => {
    expect(blockAfter(STAMP_FLOW, "function handleDone")).toContain("router.back()");
    expect(blockAfter(STAMP_FLOW, "function handleGoHome")).toContain("router.dismissTo(");
  });
});
