import { describe, expect, it } from "bun:test";

import { stripCanOpen, stripState, type StripInput } from "./strip-state";

const idle: StripInput = {
  online: true,
  waiting: 0,
  notAdded: 0,
  progress: null,
  sentFlash: null,
};

describe("what the status strip says", () => {
  it("stays out of the way when online with nothing saved", () => {
    expect(stripState(idle)).toEqual({ kind: "hidden" });
  });

  it("says offline, and how many scans are saved, when the phone has no connection", () => {
    expect(stripState({ ...idle, online: false })).toEqual({ kind: "offline", waiting: 0 });
    expect(stripState({ ...idle, online: false, waiting: 3 })).toEqual({ kind: "offline", waiting: 3 });
  });

  it("says how many scans are waiting when online but they have not gone out yet", () => {
    expect(stripState({ ...idle, waiting: 4 })).toEqual({ kind: "waiting", waiting: 4 });
  });

  it("counts down over a progress fill while sending", () => {
    const state = stripState({
      ...idle,
      waiting: 3,
      progress: { total: 4, sent: 1, notAdded: 0, remaining: 3 },
    });

    expect(state).toEqual({ kind: "sending", remaining: 3, fill: 0.25 });
  });

  it("counts a scan that was refused as done for the fill, not as still waiting", () => {
    const state = stripState({
      ...idle,
      waiting: 1,
      progress: { total: 4, sent: 2, notAdded: 1, remaining: 1 },
    });

    expect(state).toEqual({ kind: "sending", remaining: 1, fill: 0.75 });
  });

  it("never reports a fill outside 0 to 1, even for an empty progress report", () => {
    const state = stripState({ ...idle, waiting: 1, progress: { total: 0, sent: 0, notAdded: 0, remaining: 0 } });

    expect(state).toEqual({ kind: "sending", remaining: 0, fill: 0 });
  });

  it("shows the sent count with a check right after the queue emptied", () => {
    expect(stripState({ ...idle, sentFlash: 5 })).toEqual({ kind: "sent", count: 5 });
  });

  it("warns about scans that were not added, with their count", () => {
    expect(stripState({ ...idle, notAdded: 2 })).toEqual({ kind: "not_added", notAdded: 2 });
  });

  it("puts a not-added warning ahead of scans still waiting, because someone has to look at it", () => {
    expect(stripState({ ...idle, waiting: 3, notAdded: 1 })).toEqual({ kind: "not_added", notAdded: 1 });
  });

  it("keeps saying sending while a run is going, whatever else is on the phone", () => {
    const state = stripState({
      ...idle,
      online: true,
      waiting: 2,
      notAdded: 1,
      progress: { total: 2, sent: 0, notAdded: 0, remaining: 2 },
    });

    expect(state.kind).toBe("sending");
  });

  it("says offline before it says anything about scans, because they cannot go anywhere", () => {
    expect(stripState({ ...idle, online: false, waiting: 1, notAdded: 2 })).toEqual({ kind: "offline", waiting: 1 });
  });

  it("lets the sent count stand until it folds away, even with a stale not-added scan on the phone", () => {
    expect(stripState({ ...idle, sentFlash: 2, notAdded: 1 })).toEqual({ kind: "sent", count: 2 });
  });
});

describe("the strip for an employee whose offline scanning is off", () => {
  const noSaving = { ...idle, canSave: false };

  it("does not tell an offline phone that scans save, because nothing does", () => {
    expect(stripState({ ...noSaving, online: false })).toEqual({ kind: "hidden" });
  });

  it("still says offline and how many scans are saved while earlier ones wait on the phone", () => {
    expect(stripState({ ...noSaving, online: false, waiting: 3 })).toEqual({ kind: "offline", waiting: 3 });
  });

  it("still shows a not-added warning on an offline phone", () => {
    expect(stripState({ ...noSaving, online: false, notAdded: 2 })).toEqual({ kind: "not_added", notAdded: 2 });
  });

  it("sends and counts the same as everywhere else", () => {
    expect(stripState({ ...noSaving, waiting: 4 })).toEqual({ kind: "waiting", waiting: 4 });
    expect(stripState({ ...noSaving, sentFlash: 2 })).toEqual({ kind: "sent", count: 2 });
  });

  it("says offline for a phone that can save, with or without the field", () => {
    expect(stripState({ ...idle, online: false, canSave: true })).toEqual({ kind: "offline", waiting: 0 });
    expect(stripState({ ...idle, online: false })).toEqual({ kind: "offline", waiting: 0 });
  });
});

describe("whether tapping the strip has anything to list", () => {
  it.each([
    ["offline with nothing saved", 0, 0, false],
    ["the sent count once the queue emptied", 0, 0, false],
    ["offline with scans saved", 2, 0, true],
    ["scans waiting", 1, 0, true],
    ["a scan that was not added", 0, 1, true],
    ["a run that is sending", 3, 0, true],
  ] as const)("%s: %s waiting, %s not added opens a list: %s", (_name, waiting, notAdded, expected) => {
    expect(stripCanOpen({ waiting, notAdded })).toBe(expected);
  });
});
