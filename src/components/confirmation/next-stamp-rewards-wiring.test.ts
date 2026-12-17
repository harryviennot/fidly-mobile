/**
 * The "This visit comes with" notice and "Save it for next time" must be wired
 * through the stamp request, and only on the screen that is shown before the
 * customer is charged.
 *
 * `nextStampRewardsView`, `buildStampBody` and `appliedAcrossScan` are pure and
 * tested on their own, but StampFlow is React Native and Bun cannot mount it, so
 * the wiring is pinned against the source, each check scoped to the construct it
 * names, the way applied-rewards-wiring.test.ts does.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blockAfter, callArguments, sliceBetween } from "../../test-utils/sourceGuards";

const HERE = import.meta.dir;
const STAMP_FLOW = readFileSync(join(HERE, "StampFlow.tsx"), "utf8");
const NOTICE = readFileSync(join(HERE, "NextStampRewardsNotice.tsx"), "utf8");
const CUSTOMERS_API = readFileSync(join(HERE, "../../api/customers.ts"), "utf8");

// The entry state: everything the employee sees before the stamp is added.
const ENTRY_STATE = STAMP_FLOW.slice(STAMP_FLOW.indexOf("// Entry state:"));
const STAMP_SUCCESS = sliceBetween(STAMP_FLOW, "if (success && !redeemSuccess)", "const blockingCap");

describe("the notice before the stamp", () => {
  test("is drawn on the entry screen from the customer's program, with the saved choice", () => {
    expect(STAMP_FLOW).toMatch(/nextStampRewardsView\(customer\.program,\s*\w+\)/);
    expect(ENTRY_STATE).toContain("<NextStampRewardsNotice");
  });

  test("takes over from the line under the grid that names the same reward", () => {
    const [args] = callArguments(STAMP_FLOW, "pendingLine");
    expect(args).toMatch(/partwayReward:\s*nextRewards\.kind === "none"/);
  });

  test("is not drawn on any screen shown after the stamp", () => {
    expect(STAMP_SUCCESS).not.toContain("NextStampRewardsNotice");
    expect(blockAfter(STAMP_FLOW, "if (redeemSuccess && success)")).not.toContain("NextStampRewardsNotice");
  });

  test("is locked while a request is in flight and while a stamp retry is pending", () => {
    const notice = ENTRY_STATE.slice(ENTRY_STATE.indexOf("<NextStampRewardsNotice"));
    const tag = notice.slice(0, notice.indexOf("/>"));
    // A retry re-sends the same body under the same key: changing the choice
    // under it would be a different request while the first may have landed.
    expect(tag).toMatch(/disabled=\{[^}]*inFlight[^}]*retriesAdd[^}]*\}/);
  });
});

describe("Save it for next time", () => {
  test("is part of the request's identity, so a changed choice never reuses a key", () => {
    const handleAddStamp = blockAfter(STAMP_FLOW, "async function handleAddStamp");
    const [fingerprint] = callArguments(handleAddStamp, "scanFingerprint");
    expect(fingerprint).toContain("keepRewards");
  });

  test("goes out on the stamp request", () => {
    const handleAddStamp = blockAfter(STAMP_FLOW, "async function handleAddStamp");
    const [addStampArgs] = callArguments(handleAddStamp, "addStamp");
    expect(addStampArgs).toContain("keepRewards");
    expect(blockAfter(CUSTOMERS_API, "export async function addStamp")).toMatch(
      /buildStampBody\(\{[^}]*keepRewards[^}]*\}\)/
    );
  });

  test("is sent only when the saved notice is on screen", () => {
    expect(STAMP_FLOW).toMatch(/const keepRewards = \w+\.kind === "kept"/);
  });

  test("is remembered by a scan that timed out and landed, so nothing is announced as applied", () => {
    const addFailure = blockAfter(STAMP_FLOW, "async function handleAddFailure");
    const credited = blockAfter(addFailure, 'if (verdict === "credited" && fresh) {');
    const [args] = callArguments(credited, "withAppliedAcrossScan");
    expect(args).toContain("keepRewards");
    expect(args).toContain("heldBefore");
  });
});

describe("the stamp success screen after a saved reward", () => {
  test("remembers on the scan that the reward was saved, so the answer cannot undo it", () => {
    const handleAddStamp = blockAfter(STAMP_FLOW, "async function handleAddStamp");
    expect(handleAddStamp).toContain("setKeptOnScan(keepRewards)");
  });

  test("offers no redeem button after a saved reward, only the way to the next customer", () => {
    expect(STAMP_SUCCESS).toMatch(/const offersRedeem = earnedReward && !keptOnScan/);
    expect(STAMP_SUCCESS).toMatch(/\{offersRedeem \? \(/);
    // The "redeem now?" prompt belongs to the same condition.
    expect(STAMP_SUCCESS).toMatch(/\{completed && offersRedeem && </);
  });

  test("says the card was completed only for the scan that completed it", () => {
    expect(STAMP_SUCCESS).toMatch(/const rolledOver = banked\.kind === "completed"/);
    expect(STAMP_SUCCESS).toMatch(
      /\{rolledOver && \(\s*<Text[^>]*>\s*\{t\("success\.rewardBankedFor"/
    );
  });

  test("names a saved partway reward in its own note, and only reads strings the catalog has", () => {
    expect(STAMP_SUCCESS).toMatch(/savedPartway/);
    const catalog = JSON.parse(readFileSync(join(HERE, "../../locales/en/stamp.json"), "utf8"));
    const used = [...STAMP_SUCCESS.matchAll(/"success\.(savedFor\w*)"/g)].map((m) => m[1]);
    expect(used).toEqual(expect.arrayContaining(["savedFor", "savedForMany"]));
    for (const key of used) expect(catalog.success).toHaveProperty(key);
  });
});

describe("the notice component", () => {
  test("only reads strings the catalog has, for the save, the saved state and the undo", () => {
    const catalog = JSON.parse(readFileSync(join(HERE, "../../locales/en/stamp.json"), "utf8"));
    const used = [...NOTICE.matchAll(/"nextRewards\.(\w+)"/g)].map((m) => m[1]);
    expect(used).toEqual(
      expect.arrayContaining(["lead", "save", "saveMany", "saved", "savedMany", "undo"])
    );
    for (const key of used) expect(catalog.nextRewards).toHaveProperty(key);
  });
});
