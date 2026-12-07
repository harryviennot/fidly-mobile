import { describe, expect, it } from "bun:test";

import { signOutSteps } from "./sign-out-plan";

describe("what signing out asks and clears", () => {
  it.each([
    // Scans waiting: they would be deleted, so that question replaces the generic one.
    ["scans waiting, asked to confirm", { waiting: 2, notAdded: 0, confirm: true }, { ask: "scans", clearQueue: true }],
    ["scans waiting, no confirm step", { waiting: 2, notAdded: 0, confirm: false }, { ask: "scans", clearQueue: true }],
    ["scans waiting and not added", { waiting: 1, notAdded: 3, confirm: true }, { ask: "scans", clearQueue: true }],
    // Only refused scans left: nothing to lose, so no question about them, but they are deleted.
    ["only not-added rows, confirm step", { waiting: 0, notAdded: 2, confirm: true }, { ask: "generic", clearQueue: true }],
    ["only not-added rows, no confirm step", { waiting: 0, notAdded: 2, confirm: false }, { ask: null, clearQueue: true }],
    // An empty queue changes nothing about signing out.
    ["nothing saved, confirm step", { waiting: 0, notAdded: 0, confirm: true }, { ask: "generic", clearQueue: false }],
    ["nothing saved, no confirm step", { waiting: 0, notAdded: 0, confirm: false }, { ask: null, clearQueue: false }],
  ] as const)("%s", (_name, input, expected) => {
    expect(signOutSteps(input)).toEqual(expected);
  });
});
