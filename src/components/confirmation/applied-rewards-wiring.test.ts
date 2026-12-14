/**
 * The "give it now" confirmation must be wired to the stamp response, and the
 * success screen must never leave on its own while it shows.
 *
 * `appliedRewardsView` is pure and tested on its own (src/utils/appliedRewards
 * .test.ts), but StampFlow is React Native and Bun cannot mount it, so the
 * wiring is pinned against the source, each check scoped to the construct it
 * names, the way scan-flow-invariants.test.ts does.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dir;
const STAMP_FLOW = readFileSync(join(HERE, "StampFlow.tsx"), "utf8");
const ROUTE = readFileSync(join(HERE, "../../app/(protected)/stamp/[id].tsx"), "utf8");

/** The text between the matching brackets that open at `open`. */
function balanced(source: string, open: number, opener: string, closer: string): string {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === opener) depth += 1;
    else if (source[i] === closer) {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`unterminated ${opener} at ${open}`);
}

/** The argument list of every `name(...)` call in a source, whole. */
function callArguments(source: string, name: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const at = source.indexOf(`${name}(`, from);
    if (at === -1) return out;
    out.push(balanced(source, at + name.length, "(", ")"));
    from = at + name.length;
  }
}

/** The `{ ... }` block that follows a marker. Throws when the marker is gone. */
function blockAfter(source: string, marker: string): string {
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`"${marker}" is not in the source any more`);
  return balanced(source, source.indexOf("{", start), "{", "}");
}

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
    expect(STAMP_SUCCESS).toContain("appliedRewardsView(success.applied_rewards)");
    expect(STAMP_SUCCESS).toContain("<AppliedRewardsBanner");
  });

  test("is not drawn on the held-reward redemption screen", () => {
    const redeemSuccess = blockAfter(STAMP_FLOW, "if (redeemSuccess && success)");
    expect(redeemSuccess).not.toContain("AppliedRewardsBanner");
  });

  test("is drawn on a replayed answer too, so a retried scan still tells the employee", () => {
    // The banner reads the response, not the "already counted" flag.
    const at = STAMP_SUCCESS.indexOf("<AppliedRewardsBanner");
    expect(at).toBeGreaterThan(-1);
    const tag = STAMP_SUCCESS.slice(at, STAMP_SUCCESS.indexOf("/>", at) + 2);
    expect(tag).not.toContain("alreadyCounted");
  });

  test("asks for the heavy reward haptic when a reward was applied", () => {
    const addStamp = blockAfter(STAMP_FLOW, "async function handleAddStamp");
    expect(callArguments(addStamp, "celebrate").join("")).toContain("applied");
  });
});

describe("a scan that timed out and then turned out to have landed", () => {
  // No response to read, so the confirmation is rebuilt from the re-read card.
  const addFailure = blockAfter(STAMP_FLOW, "async function handleAddFailure");
  const credited = blockAfter(addFailure, 'if (verdict === "credited" && fresh) {');

  test("fills applied_rewards from the card the scan moved across", () => {
    expect(credited).toContain("appliedAcrossScan(");
    expect(credited).toContain("applied_rewards");
  });

  test("still builds the rest of the success from the fresh snapshot", () => {
    expect(credited).toContain("reconciledResponse(fresh)");
  });

  test("hands the helper the pre-scan stamps and the card size on both sides of the scan", () => {
    const call = callArguments(credited, "appliedAcrossScan").join("");
    expect(call).toContain("before.stamps");
    expect(call).toContain("beforeTotal");
    expect(call).toContain("afterTotal");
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
    expect(STAMP_FLOW.match(/\brouter\./g)?.length).toBe(2);
  });
});
