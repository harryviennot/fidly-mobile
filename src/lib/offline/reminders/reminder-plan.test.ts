import { describe, expect, it } from "bun:test";

import { DAY, HOUR, NOW, isoAt } from "../fake-phone";
import { REMINDER_IDS, planReminders, shouldOfferReminders } from "./reminder-plan";
import type { QueuedScan } from "../queue/types";

function waitingScan(scannedAt: number): QueuedScan {
  return {
    clientKey: `key-${scannedAt}`,
    userId: "user-a",
    businessId: "biz-1",
    qrId: "card-1",
    action: "stamp",
    scannedAt: isoAt(scannedAt),
    status: "waiting",
    attempts: 0,
  };
}

const base = { now: NOW, permission: "granted" as const, existingAts: [], keepCadence: false };

describe("which reminders to schedule and which to cancel", () => {
  it("cancels every reminder and schedules none once nothing is waiting", () => {
    const plan = planReminders({ ...base, waiting: [] });

    expect(plan.cancel).toEqual(REMINDER_IDS);
    expect(plan.schedule).toEqual([]);
  });

  it("schedules a first reminder in an hour, daily ones, and a last one for a scan saved just now", () => {
    const plan = planReminders({ ...base, waiting: [waitingScan(NOW)] });

    expect(plan.schedule.map((r) => [r.kind, (r.at - NOW) / HOUR])).toEqual([
      ["first", 1],
      ["daily", 25],
      ["daily", 49],
      ["daily", 73],
      ["daily", 97],
      ["daily", 121],
      ["last", 144],
    ]);
  });

  it("gives every reminder a fixed identifier, so scheduling again replaces them instead of stacking", () => {
    const first = planReminders({ ...base, waiting: [waitingScan(NOW)] });
    const again = planReminders({ ...base, now: NOW + 5 * HOUR, waiting: [waitingScan(NOW)] });

    expect(first.schedule.map((r) => r.id)).toEqual(again.schedule.map((r) => r.id));
    expect(new Set(first.schedule.map((r) => r.id)).size).toBe(first.schedule.length);
    // Everything scheduled before is cancelled first.
    expect(again.cancel).toEqual(REMINDER_IDS);
    for (const r of first.schedule) expect(REMINDER_IDS).toContain(r.id);
  });

  it("measures from the oldest waiting scan, not the newest", () => {
    const plan = planReminders({
      ...base,
      waiting: [waitingScan(NOW - 6 * DAY), waitingScan(NOW)],
    });

    expect(plan.schedule).toEqual([expect.objectContaining({ kind: "last", at: NOW + HOUR })]);
  });

  it("schedules nothing when the employee refused notifications, but still clears what is there", () => {
    const plan = planReminders({ ...base, permission: "denied", waiting: [waitingScan(NOW)] });

    expect(plan.schedule).toEqual([]);
    expect(plan.cancel).toEqual(REMINDER_IDS);
  });

  it("schedules nothing before notifications were ever asked about", () => {
    const plan = planReminders({ ...base, permission: "undetermined", waiting: [waitingScan(NOW)] });

    expect(plan.schedule).toEqual([]);
  });

  it("schedules nothing for a scan that is past expiry", () => {
    const plan = planReminders({ ...base, waiting: [waitingScan(NOW - 7 * DAY - HOUR)] });

    expect(plan.schedule).toEqual([]);
  });

  describe("a background run that left scans waiting", () => {
    it("keeps the cadence the app set when it went to the background, so the first reminder is not pushed out every 15 minutes", () => {
      const wentToBackground = NOW;
      const firstAt = wentToBackground + HOUR;
      const runAt = NOW + 30 * 60_000;

      const plan = planReminders({
        waiting: [waitingScan(NOW)],
        now: runAt,
        permission: "granted",
        existingAts: [firstAt, firstAt + DAY],
        keepCadence: true,
      });

      expect(plan.schedule[0]).toMatchObject({ kind: "first", at: firstAt });
      expect(plan.schedule.at(-1)).toMatchObject({ kind: "last", at: NOW + 6 * DAY });
    });

    it("moves the last reminder when sending changed which scan is the oldest", () => {
      const firstAt = NOW + HOUR;
      // The 4-day-old scan went out; the oldest left is 1 day old.
      const plan = planReminders({
        waiting: [waitingScan(NOW - DAY)],
        now: NOW,
        permission: "granted",
        existingAts: [firstAt, NOW + 2 * DAY, NOW + 3 * DAY],
        keepCadence: true,
      });

      expect(plan.schedule.at(-1)).toMatchObject({ kind: "last", at: NOW - DAY + 6 * DAY });
    });

    it("starts from now when nothing was scheduled before", () => {
      const plan = planReminders({ ...base, keepCadence: true, waiting: [waitingScan(NOW)] });

      expect(plan.schedule[0]).toMatchObject({ kind: "first", at: NOW + HOUR });
    });

    it("never schedules a reminder in the past", () => {
      const plan = planReminders({
        waiting: [waitingScan(NOW - 2 * DAY)],
        now: NOW,
        permission: "granted",
        // The first reminder was due 3 hours ago and never fired.
        existingAts: [NOW - 3 * HOUR],
        keepCadence: true,
      });

      for (const r of plan.schedule) expect(r.at).toBeGreaterThan(NOW);
    });
  });
});

describe("when the saved screen offers reminders", () => {
  it.each([
    // Never answered the system question: offer, on every offline save until they do.
    ["undetermined", true],
    // Answered once, either way: the offer is gone, and a refusal is final.
    ["granted", false],
    ["denied", false],
  ] as const)("with notifications %s the offer is shown: %s", (permission, expected) => {
    expect(shouldOfferReminders(permission)).toBe(expected);
  });
});
