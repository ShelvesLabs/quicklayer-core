import { zoneClock } from "@shelveslabs/data";
import { describe, expect, it } from "vitest";
import { DAY, HOUR } from "../../src/shared/time";
import {
  type Calendar,
  type CalendarPeriod,
  dayStart,
  localDay,
  type PeriodSpan,
  periodOf,
  previousPeriod,
  type Weekday,
} from "../../src/stats/periods";
import { emptySummary } from "../../src/stats/summary";

const at = (text: string) => Date.parse(text);
const day = (text: string) => at(`${text}T00:00:00Z`) / DAY;

function calendarIn(timeZone: string, now: string, weekStart?: Weekday): Calendar {
  const zone = zoneClock(timeZone);
  return { now: at(now), tzOffsetMin: (t) => -zone.offsetMinutes(t), weekStart };
}

/** The period's days as dates, and its length in hours. */
const told = ({ firstDay, lastDay, from, to }: CalendarPeriod) => [
  new Date(firstDay * DAY).toISOString().slice(0, 10),
  new Date(lastDay * DAY).toISOString().slice(0, 10),
  (to - from) / HOUR,
];

describe("calendar periods", () => {
  const utc = calendarIn("UTC", "2026-12-23T14:00:00Z");

  it.each<[string, PeriodSpan, (string | number)[]]>([
    ["today", { unit: "day" }, ["2026-12-23", "2026-12-23", 24]],
    ["a week from Sunday", { unit: "week" }, ["2026-12-20", "2026-12-26", 168]],
    ["a month", { unit: "month" }, ["2026-12-01", "2026-12-31", 744]],
    [
      "a leap February",
      { unit: "month", day: day("2028-02-10") },
      ["2028-02-01", "2028-02-29", 696],
    ],
    ["a year", { unit: "year" }, ["2026-01-01", "2026-12-31", 8760]],
    ["the last days", { lastDays: 7 }, ["2026-12-17", "2026-12-23", 168]],
    [
      "a range",
      { from: day("2026-10-30"), to: day("2026-11-02") },
      ["2026-10-30", "2026-11-02", 96],
    ],
  ])("gives %s", (_, span, days) => {
    expect(told(periodOf(span, utc))).toEqual(days);
  });

  it.each<[Weekday, string]>([
    [1, "2026-12-21"],
    [3, "2026-12-23"],
    [4, "2026-12-17"],
  ])("starts the week on the day asked (%i)", (weekStart, first) => {
    expect(told(periodOf({ unit: "week" }, { ...utc, weekStart }))[0]).toBe(first);
  });

  it("starts where the summary of the same days does, with a fixed offset", () => {
    const calendar = { now: utc.now, tzOffsetMin: () => 180 };
    const last = periodOf({ lastDays: 30 }, calendar);
    expect(last.from).toBe(emptySummary("month", utc.now, 180).from);
  });

  it("is in progress only while now is inside", () => {
    expect(periodOf({ unit: "week" }, utc).inProgress).toBe(true);
    expect(periodOf({ unit: "week", day: day("2026-12-10") }, utc).inProgress).toBe(false);
    expect(periodOf({ unit: "day", day: day("2026-12-24") }, utc).inProgress).toBe(false);
  });
});

describe("days the clock changes on", () => {
  const lengths = (timeZone: string, date: string) =>
    told(
      periodOf({ unit: "day", day: day(date) }, calendarIn(timeZone, "2026-12-23T12:00:00Z")),
    )[2];

  it.each([
    ["America/New_York", "2026-03-08", 23],
    ["America/New_York", "2026-11-01", 25],
    ["Europe/Lisbon", "2026-03-29", 23],
    // The clock goes from midnight to one.
    ["America/Sao_Paulo", "2018-11-04", 23],
    // The clock goes from midnight back to eleven, still the day before.
    ["America/Sao_Paulo", "2018-02-17", 25],
    // The clock goes from one back to midnight, the same day twice at midnight.
    ["America/Havana", "2026-11-01", 25],
    ["Australia/Lord_Howe", "2026-10-04", 23.5],
  ])("measures the day in %s on %s", (timeZone, date, hours) => {
    expect(lengths(timeZone, date)).toBe(hours);
  });

  it("leaves no instant between two days, and none in both", () => {
    const calendar = calendarIn("America/Sao_Paulo", "2018-12-01T12:00:00Z");
    for (let d = day("2018-02-10"); d < day("2018-11-10"); d++) {
      const start = dayStart(d, calendar);
      expect([localDay(start - 1, calendar), localDay(start, calendar)]).toEqual([d - 1, d]);
    }
  });
});

describe("the period before", () => {
  const before = (span: PeriodSpan, calendar: Calendar) => told(previousPeriod(span, calendar));
  const utc = calendarIn("UTC", "2026-12-23T14:00:00Z");

  it("stops where now is in a period still in progress", () => {
    const previous = previousPeriod({ unit: "month" }, utc);
    expect(previous.to).toBe(at("2026-11-23T14:00:00Z"));
    expect(previous).toMatchObject({ cut: true, inProgress: false, lastDay: day("2026-11-23") });
    expect(before({ unit: "day" }, utc)).toEqual(["2026-12-22", "2026-12-22", 14]);
    expect(before({ unit: "year" }, utc).slice(0, 2)).toEqual(["2025-01-01", "2025-12-23"]);
    expect(before({ lastDays: 7 }, utc)).toEqual(["2026-12-10", "2026-12-16", 158]);
  });

  it("is whole against a period that ended, and next to it", () => {
    const span = { from: day("2026-12-01"), to: day("2026-12-10") };
    expect(before(span, utc)).toEqual(["2026-11-21", "2026-11-30", 240]);
    expect(previousPeriod(span, utc).cut).toBe(false);
    expect(previousPeriod(span, utc).to).toBe(periodOf(span, utc).from);
  });

  it("is whole when it is shorter than what the current one has reached", () => {
    const calendar = calendarIn("UTC", "2026-03-31T14:00:00Z");
    expect(before({ unit: "month" }, calendar)).toEqual(["2026-02-01", "2026-02-28", 672]);
    expect(previousPeriod({ unit: "month" }, calendar).cut).toBe(false);
  });

  it("stops as many days in, on another date after a 29 February", () => {
    const calendar = calendarIn("UTC", "2028-03-01T14:00:00Z");
    expect(previousPeriod({ unit: "year" }, calendar).to).toBe(at("2027-03-02T14:00:00Z"));
  });

  it("stops at the same time of day across a clock change", () => {
    const calendar = calendarIn("America/New_York", "2026-03-08T18:00:00Z");
    expect(previousPeriod({ unit: "day" }, calendar).to).toBe(at("2026-03-07T19:00:00Z"));
  });
});
