/**
 * The stamp grid and the hint line under it must be wired to the reward ladder.
 *
 * `rewardSlots`, `partwayRewardReached` and `pendingLine` are pure and tested on
 * their own (src/utils/stampRewards.test.ts), but the components are React
 * Native and Bun cannot mount them, so nothing else notices if a grid stops
 * being handed the ladder or the hint line stops reading the helper. Each check
 * is scoped to the construct it names, the way scan-flow-invariants.test.ts does.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const STAMP_FLOW = readFileSync(join(import.meta.dir, "StampFlow.tsx"), "utf8");
const STAMP_GRID = readFileSync(join(import.meta.dir, "StampGrid.tsx"), "utf8");

/** Every self-closing `<Tag ... />` in a source, whole. */
function selfClosingTags(source: string, tag: string): string[] {
  return source.match(new RegExp(`<${tag}\\b[\\s\\S]*?/>`, "g")) ?? [];
}

describe("StampFlow", () => {
  test("hands the program's ladder to every stamp grid it draws", () => {
    const grids = selfClosingTags(STAMP_FLOW, "StampGrid");
    // The scan screen and the success screen.
    expect(grids.length).toBe(2);
    for (const grid of grids) expect(grid).toContain("rewards={customer.program?.rewards}");
  });

  test("picks the hint line through the shared priority helper", () => {
    expect(STAMP_FLOW).toContain("pendingLine({");
    expect(STAMP_FLOW).toContain("partwayRewardReached({");
  });

  test("words the partway line from the reward's own name", () => {
    expect(STAMP_FLOW).toMatch(/t\("quantity\.unlocksReward",\s*\{\s*name:/);
  });
});

describe("StampGrid", () => {
  test("draws a gift on the stamps the ladder names", () => {
    expect(STAMP_GRID).toContain("rewardSlots(");
    expect(STAMP_GRID).toContain("<Gift");
  });
});
