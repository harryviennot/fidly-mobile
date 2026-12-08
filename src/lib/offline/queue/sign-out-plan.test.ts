import { describe, expect, it } from "bun:test";

import { signOutSteps } from "./sign-out-plan";

describe("what signing out asks", () => {
  it.each([
    // Scans waiting: they would be deleted, so that question replaces the generic one.
    ["scans waiting, asked to confirm", { waiting: 2, confirm: true }, { ask: "scans" }],
    ["scans waiting, no confirm step", { waiting: 2, confirm: false }, { ask: "scans" }],
    // Nothing waiting: nothing to lose, so no question about the queue.
    ["nothing waiting, confirm step", { waiting: 0, confirm: true }, { ask: "generic" }],
    ["nothing waiting, no confirm step", { waiting: 0, confirm: false }, { ask: null }],
  ] as const)("%s", (_name, input, expected) => {
    expect(signOutSteps(input)).toEqual(expected);
  });

  it("has no say in whether the queue is cleared: that happens on every sign-out", () => {
    // An unreadable queue reads as empty, so "nothing waiting" cannot mean "nothing stored".
    expect(Object.keys(signOutSteps({ waiting: 0, confirm: false }))).toEqual(["ask"]);
  });
});
