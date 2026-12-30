import { describe, expect, it } from "vitest";
import {
  clockMinute,
  endingAt,
  onDay,
  openedAt,
  type SessionTimes,
  startingAt,
  wholeSeconds,
} from "../../src/presentation/session-times";
import { DAY, HOUR, MINUTE, SECOND } from "../../src/shared/time";
import { type Calendar, localDay } from "../../src/stats/periods";
import { at, calendarIn } from "../stats/plays";

const dayOf = (date: string) => at(date) / DAY;
const clock = (text: string) => at(`1970-01-01T${text}:00Z`) / MINUTE;

const times = (start: number, end: number, activeMs = end - start) =>
  openedAt({ start, end, activeMs });

/** What the clock on the wall shows from the start to the end. */
function shown(zone: string, { start, end }: SessionTimes): string {
  const format = new Intl.DateTimeFormat("sv", {
    timeZone: zone,
    dateStyle: "short",
    timeStyle: "short",
  });
  return `${format.format(start)} to ${format.format(end)}`;
}

/** What the fields show. */
const fields = (of: SessionTimes, calendar: Calendar) =>
  [of.start, of.end].map((instant) => {
    const minute = clockMinute(instant, calendar);
    const date = new Date(localDay(instant, calendar) * DAY + minute * MINUTE).toISOString();
    return date.slice(0, 16).replace("T", " ");
  });

// The days the clock goes back and forward, one of them at midnight.
const CHANGES = [
  ["America/New_York", "2026-11-01"],
  ["America/New_York", "2026-03-08"],
  ["America/Sao_Paulo", "2018-02-17"],
  ["America/Sao_Paulo", "2018-11-04"],
  ["Europe/Lisbon", "2026-10-25"],
  ["Europe/Lisbon", "2026-03-29"],
] as const;

describe.each(CHANGES)("in %s on %s, the clock changing", (zone, date) => {
  const calendar = calendarIn(zone, at(`${date}T12:00:00Z`));
  const noon = startingAt(onDay(times(0, HOUR), dayOf(date), calendar), 12 * 60, calendar);

  it("fields show what the clock did through the day and around it", () => {
    for (let hour = -36; hour < 36; hour++) {
      const start = noon.start + hour * HOUR + 7 * MINUTE;
      const of = times(start, start + 50 * MINUTE);
      expect(fields(of, calendar).join(" to ")).toBe(shown(zone, of));
    }
  });

  it("every time set is the time shown, or the one the clock skipped to", () => {
    const minutes = Array.from({ length: 288 }, (_, n) => n * 5);
    const set = (minute: number) => clockMinute(startingAt(noon, minute, calendar).start, calendar);
    const forward = calendar.tzOffsetMin(noon.start - DAY) > calendar.tzOffsetMin(noon.start + DAY);
    expect(minutes.filter((minute) => set(minute) !== minute)).toHaveLength(forward ? 12 : 0);
  });

  it("a step on and a step back give the same hours", () => {
    const next = endingAt(startingAt(noon, 11 * 60, calendar), 14 * 60, calendar);
    const back = endingAt(startingAt(next, 12 * 60, calendar), 13 * 60, calendar);
    expect([back.start, back.end - back.start]).toEqual([noon.start, HOUR]);
  });

  it("a session brought from another day keeps its time of day and how long it was", () => {
    const from = at("2026-06-10T15:00:00Z");
    const moved = onDay(times(from, from + 70 * MINUTE), dayOf(date), calendar);
    expect(localDay(moved.start, calendar)).toBe(dayOf(date));
    expect(moved.end - moved.start).toBe(70 * MINUTE);
    const away = onDay(moved, dayOf("2026-06-10"), calendar);
    expect(clockMinute(away.start, calendar)).toBe(clockMinute(moved.start, calendar));
  });
});

describe("the hour the clock goes over twice", () => {
  const calendar = calendarIn("America/New_York", at("2026-11-02T12:00:00Z"));
  const summer = at("2026-11-01T05:40:00Z");
  const winter = summer + HOUR;

  it("stays the one the session was in", () => {
    for (const start of [summer, winter]) {
      const of = times(start, start + 10 * MINUTE);
      expect(clockMinute(start, calendar)).toBe(clock("01:40"));
      const set = startingAt(of, clock("01:35"), calendar);
      expect(set.start).toBe(start - 5 * MINUTE);
      expect(endingAt(set, clock("01:55"), calendar).end).toBe(start + 15 * MINUTE);
    }
  });

  it("is reached from each side", () => {
    const before = times(summer - HOUR, winter + 2 * HOUR);
    expect(startingAt(before, clock("01:40"), calendar).start).toBe(summer);
    expect(endingAt(before, clock("01:40"), calendar).end).toBe(winter);
  });
});

describe("the hour the clock skips", () => {
  const calendar = calendarIn("America/New_York", at("2026-03-09T12:00:00Z"));
  const skip = at("2026-03-08T07:00:00Z");

  it("is stepped over both ways", () => {
    const before = times(skip - 5 * MINUTE, skip + HOUR);
    expect(clockMinute(before.start, calendar)).toBe(clock("01:55"));
    const over = startingAt(before, clock("02:00"), calendar);
    expect([over.start, clockMinute(over.start, calendar)]).toEqual([skip, clock("03:00")]);
    expect(startingAt(over, clock("02:55"), calendar).start).toBe(before.start);
  });
});

describe("what the user did not touch", () => {
  const calendar = calendarIn("UTC", at("2026-12-23T12:00:00Z"));
  const start = at("2026-12-20T10:00:10.300Z");
  const end = at("2026-12-20T10:30:50.900Z");

  it("goes whole to another day, and still holds the time played", () => {
    const moved = onDay(times(start, end), dayOf("2026-12-21"), calendar);
    expect([moved.start, moved.end]).toEqual([start + DAY, end + DAY]);
    expect(wholeSeconds(moved)).toBe(30 * MINUTE + 40 * SECOND);
  });

  it("stays to the millisecond while the other end moves", () => {
    const of = times(start, end);
    expect(endingAt(of, clock("10:45"), calendar).start).toBe(start);
    expect(startingAt(of, clock("10:05"), calendar).end).toBe(end);
  });

  it("is what it was when an end comes back to its minute", () => {
    const gone = endingAt(times(start, end), clock("10:35"), calendar);
    expect(endingAt(gone, clock("10:30"), calendar)).toEqual(times(start, end));
  });

  it("rounds a time as a correction does when it never fit the hours", () => {
    expect(wholeSeconds(times(start, end, 40 * MINUTE + 600))).toBe(40 * MINUTE + SECOND);
  });
});

describe("the day a session ends on", () => {
  const calendar = calendarIn("UTC", at("2026-12-23T12:00:00Z"));
  const start = at("2026-12-20T10:00:00Z");

  it("is the first the clock shows the time on after the start", () => {
    const of = times(start, start + HOUR);
    expect(endingAt(of, clock("09:00"), calendar).end).toBe(start + 23 * HOUR);
    expect(endingAt(of, clock("10:05"), calendar).end).toBe(start + 5 * MINUTE);
  });

  it("stays past a day for a session that opened longer than one", () => {
    const of = times(start, start + 26 * HOUR, HOUR);
    expect(startingAt(of, clock("10:05"), calendar).end).toBe(start + 26 * HOUR);
    expect(endingAt(of, clock("12:05"), calendar).end).toBe(start + 26 * HOUR + 5 * MINUTE);
    expect(endingAt(of, clock("11:55"), calendar).end).toBe(start + 26 * HOUR - 5 * MINUTE);
  });
});
