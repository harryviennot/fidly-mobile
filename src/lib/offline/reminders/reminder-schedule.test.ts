import { describe, expect, it } from "bun:test";

import { DAY, HOUR, NOW, isoAt } from "../fake-phone";
import { reminderSchedule } from "./reminder-schedule";

describe("reminders for scans that are still waiting", () => {
  it("has none for an empty queue", () => {
    expect(reminderSchedule({ waitingCount: 0, oldestScannedAt: isoAt(NOW), now: NOW })).toEqual([]);
  });

  it("starts an hour after a scan saved just now, then daily, ending the day before it expires", () => {
    const list = reminderSchedule({ waitingCount: 1, oldestScannedAt: isoAt(NOW), now: NOW });

    expect(list.map((r) => [r.kind, (r.at - NOW) / HOUR])).toEqual([
      ["first", 1],
      ["daily", 25],
      ["daily", 49],
      ["daily", 73],
      ["daily", 97],
      ["daily", 121],
      ["last", 144],
    ]);
  });

  it("sends only the last reminder, an hour from now, for a scan with a day left", () => {
    const list = reminderSchedule({ waitingCount: 1, oldestScannedAt: isoAt(NOW - 6 * DAY), now: NOW });

    expect(list).toEqual([{ kind: "last", at: NOW + HOUR }]);
  });

  it("sends a first reminder and then the last one for a scan with 36 hours left", () => {
    const list = reminderSchedule({ waitingCount: 1, oldestScannedAt: isoAt(NOW - 132 * HOUR), now: NOW });

    expect(list.map((r) => [r.kind, (r.at - NOW) / HOUR])).toEqual([
      ["first", 1],
      ["last", 12],
    ]);
  });

  it("drops a daily reminder that would land within 12 hours of the last one", () => {
    // Oldest scan is 84 h old: the last reminder is due 60 h from now and the
    // third slot (49 h) would sit 11 h before it.
    const list = reminderSchedule({ waitingCount: 2, oldestScannedAt: isoAt(NOW - 84 * HOUR), now: NOW });

    expect(list.map((r) => [r.kind, (r.at - NOW) / HOUR])).toEqual([
      ["first", 1],
      ["daily", 25],
      ["last", 60],
    ]);
  });

  it.each([
    ["a scan with less than an hour left", 7 * DAY - 30 * 60_000],
    ["a scan that has expired", 8 * DAY],
  ])("has none for %s", (_label, age) => {
    expect(reminderSchedule({ waitingCount: 1, oldestScannedAt: isoAt(NOW - age), now: NOW })).toEqual([]);
  });

  it("never schedules a reminder at or after the expiry", () => {
    for (const ageHours of [0, 5, 30, 71, 100, 130, 143, 150, 160]) {
      const oldest = NOW - ageHours * HOUR;
      const list = reminderSchedule({ waitingCount: 1, oldestScannedAt: isoAt(oldest), now: NOW });
      for (const reminder of list) {
        expect(reminder.at).toBeGreaterThan(NOW);
        expect(reminder.at).toBeLessThan(oldest + 7 * DAY);
      }
    }
  });

  it("ends with exactly one last reminder, and never a second one", () => {
    const list = reminderSchedule({ waitingCount: 3, oldestScannedAt: isoAt(NOW - 2 * DAY), now: NOW });

    expect(list.filter((r) => r.kind === "last")).toHaveLength(1);
    expect(list.at(-1)?.kind).toBe("last");
  });
});
