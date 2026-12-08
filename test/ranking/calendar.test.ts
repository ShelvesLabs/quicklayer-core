import { describe, expect, it } from "vitest";
import { DAY, dayIndex, MINUTE } from "../../src/shared/time";

describe("calendar", () => {
  it("gives the local calendar day for a time zone offset", () => {
    const shortlyAfterMidnight = Date.UTC(2026, 9, 15, 0, 30);
    const utcDay = Math.floor(shortlyAfterMidnight / DAY);
    expect(dayIndex(shortlyAfterMidnight)).toBe(utcDay);
    // Sixty minutes to add to local time to reach UTC: local time is still the previous day.
    expect(dayIndex(shortlyAfterMidnight, 60)).toBe(utcDay - 1);
    expect(dayIndex(shortlyAfterMidnight, -60)).toBe(utcDay);
    expect(dayIndex(shortlyAfterMidnight + 30 * MINUTE, 60)).toBe(utcDay);
  });
});
