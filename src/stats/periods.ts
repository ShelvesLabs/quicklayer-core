// The spans of local days a report covers. The time zone is asked at each instant, so a day the
// clock changes on is 23 or 25 hours long and still one day.
import { zoned } from "../history/instants";
import { DAY, dayIndex, MINUTE } from "../shared/time";
import type { DayRange } from "./summary";

/**
 * A day of the week as `Date#getDay` numbers it: 0 is Sunday.
 * @since 0.3.0
 */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * What the local days are read with.
 * @since 0.3.0
 */
export interface Calendar {
  /** The time to read at, in ms since the epoch. */
  readonly now: number;
  /** The time zone offset in force at an instant, in minutes, as `Date#getTimezoneOffset` gives it. */
  tzOffsetMin(at: number): number;
  /** The day a week starts on. Defaults to Sunday. */
  readonly weekStart?: Weekday;
}

/**
 * A unit of the calendar.
 * @since 0.3.0
 */
export type CalendarUnit = "day" | "week" | "month" | "year";

/**
 * What a period covers: the calendar unit that holds `day` (today when left out), the last days
 * ending today, or a range of days.
 * @since 0.3.0
 */
export type PeriodSpan =
  | { readonly unit: CalendarUnit; readonly day?: number }
  | { readonly lastDays: number }
  | DayRange;

/**
 * A span of local days, as instants.
 * @since 0.3.0
 */
export interface CalendarPeriod {
  /** Its first instant, in ms since the epoch. */
  readonly from: number;
  /** The first instant after it, in ms since the epoch; ahead of now while the period runs. */
  readonly to: number;
  /** Its first local day (`dayIndex`). */
  readonly firstDay: number;
  /** Its last local day, included. */
  readonly lastDay: number;
  /** Whether now is inside it. */
  readonly inProgress: boolean;
  /** Whether it stops short, at the point the period it is compared with has reached. */
  readonly cut: boolean;
}

/** The local day of an instant. */
export const localDay = (at: number, calendar: Calendar) => dayIndex(at, calendar.tzOffsetMin(at));

/** The first instant of a local day: where the clock skips midnight, the one it skips to. */
export const dayStart = (day: number, calendar: Calendar) => instantOf(day * DAY, calendar);

const instantOf = (local: number, calendar: Calendar) =>
  zoned(local, (at) => -calendar.tzOffsetMin(at) * MINUTE);

// Day 0, the first of 1970, was a Thursday.
export const weekdayOf = (day: number) => ((((day + 4) % 7) + 7) % 7) as Weekday;

const firstOf = (year: number, month: number) => Date.UTC(year, month, 1) / DAY;

function weekOf(day: number, start: Weekday): DayRange {
  const from = day - ((weekdayOf(day) - start + 7) % 7);
  return { from, to: from + 6 };
}

function monthOf(day: number): DayRange {
  const date = new Date(day * DAY);
  const [year, month] = [date.getUTCFullYear(), date.getUTCMonth()];
  return { from: firstOf(year, month), to: firstOf(year, month + 1) - 1 };
}

function yearOf(day: number): DayRange {
  const year = new Date(day * DAY).getUTCFullYear();
  return { from: firstOf(year, 0), to: firstOf(year + 1, 0) - 1 };
}

const UNITS: Readonly<Record<CalendarUnit, (day: number, weekStart: Weekday) => DayRange>> = {
  day: (day) => ({ from: day, to: day }),
  week: weekOf,
  month: monthOf,
  year: yearOf,
};

function daysOf(span: PeriodSpan, calendar: Calendar): DayRange {
  if ("from" in span) return span;
  const today = localDay(calendar.now, calendar);
  if ("lastDays" in span) return { from: today - span.lastDays + 1, to: today };
  return UNITS[span.unit](span.day ?? today, calendar.weekStart ?? 0);
}

/** The same unit before, or as many days as the range has. */
function daysBefore(span: PeriodSpan, days: DayRange, calendar: Calendar): DayRange {
  if ("unit" in span) return UNITS[span.unit](days.from - 1, calendar.weekStart ?? 0);
  return { from: 2 * days.from - days.to - 1, to: days.from - 1 };
}

function periodOver(days: DayRange, calendar: Calendar): CalendarPeriod {
  const from = dayStart(days.from, calendar);
  const to = dayStart(days.to + 1, calendar);
  const inProgress = calendar.now >= from && calendar.now < to;
  return { from, to, firstDay: days.from, lastDay: days.to, inProgress, cut: false };
}

/**
 * The period of a span.
 * @since 0.3.0
 * @example
 * const { now, tzOffsetMin } = systemClock;
 * const calendar = { now: now(), tzOffsetMin, weekStart: 1 as const };
 * periodOf({ unit: "month" }, calendar);
 * periodOf({ lastDays: 30 }, calendar);
 */
export const periodOf = (span: PeriodSpan, calendar: Calendar): CalendarPeriod =>
  periodOver(daysOf(span, calendar), calendar);

/** Now's time of day, as many days after the first one as now is after its own period's. */
function samePoint(first: number, current: CalendarPeriod, calendar: Calendar): number {
  const localNow = calendar.now - calendar.tzOffsetMin(calendar.now) * MINUTE;
  return instantOf(localNow + (first - current.firstDay) * DAY, calendar);
}

/**
 * The period before a span's: the calendar unit before, or as many days just before a range.
 * Against a period still in progress it is `cut` where now is in that one, unless it ends before:
 * as many days after its first and at the same time of day, so after a 29 February the date it
 * stops on is not the same one.
 * @since 0.3.0
 */
export function previousPeriod(span: PeriodSpan, calendar: Calendar): CalendarPeriod {
  const current = periodOf(span, calendar);
  const days = { from: current.firstDay, to: current.lastDay };
  const whole = periodOver(daysBefore(span, days, calendar), calendar);
  if (!current.inProgress) return whole;
  const at = samePoint(whole.firstDay, current, calendar);
  return at < whole.to ? { ...whole, to: at, lastDay: localDay(at, calendar), cut: true } : whole;
}
