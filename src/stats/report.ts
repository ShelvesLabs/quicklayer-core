// One report of a period, read from the history's view: the totals, and the same play by game, by
// day, by day of the week and by device. A session counts whole on the local day it started, but in
// a cut period only up to the cut.
import { type Coverage, coverageOf, within } from "./coverage";
import { type Calendar, type CalendarPeriod, localDay, type Weekday, weekdayOf } from "./periods";
import {
  countOf,
  grouped,
  median,
  type Play,
  type PlayHistory,
  playsOf,
  playUntil,
  splitUnsurely,
  summed,
  timeOf,
  wholeSessions,
} from "./plays";
import { inScope, type PlayScope } from "./scope";
import { longestOf, measuresOf, type SessionMeasures } from "./session-measures";

export type { AccountCoverage, Coverage } from "./coverage";
export type { ReportHour, SessionMeasures } from "./session-measures";

/**
 * Play added up.
 * @since 0.3.0
 */
export interface PlayCount {
  /** Active time, in ms. */
  readonly activeMs: number;
  /** Sessions, those of the daily totals included. */
  readonly sessions: number;
  /** The sessions only a daily total tells, with no hour, length or mark of their own. */
  readonly folded: number;
}

/**
 * One local day of a report; time two games shared counts once.
 * @since 0.3.0
 */
export interface ReportDay extends PlayCount {
  /** The local day (`dayIndex`). */
  readonly day: number;
  /** Games played on it. */
  readonly games: number;
}

/**
 * One day of the week, over all of a report's days.
 * @since 0.3.0
 */
export interface ReportWeekday extends PlayCount {
  /** The day of the week. */
  readonly weekday: Weekday;
  /** How many of them the report has, played or not. */
  readonly days: number;
}

/**
 * One device's play; time two games shared counts once.
 * @since 0.3.0
 */
export interface ReportDevice extends PlayCount {
  /** The device's id. */
  readonly device: string;
  /** Whether it is this one. */
  readonly own: boolean;
  /** The source an import brought its play from, as an opaque id; absent for recorded play. */
  readonly origin?: string;
}

/**
 * One game's play in a period: the sum of its own sessions.
 * @since 0.3.0
 */
export interface ReportGame extends PlayCount {
  /** The game's app id. */
  readonly appId: number;
  /** The game's name, when known. */
  readonly name?: string;
  /** Its time over the period's. Together the shares pass 1 when `sharedMs` is not zero. */
  readonly share: number;
  /** Days played in the period. */
  readonly days: number;
  /** When it was last played in the period, in ms since the epoch. */
  readonly lastPlayed: number;
  /** Its middle session kept whole, in ms; null when only daily totals tell of it. */
  readonly medianMs: number | null;
  /** Its longest session kept whole, in ms; null when only daily totals tell of it. */
  readonly longestMs: number | null;
  /** Its first play the history still holds, in any period; it may have been played before. */
  readonly firstKept: number;
  /** Its last play the history holds, in any period. */
  readonly lastKept: number;
}

/**
 * A period's totals.
 * @since 0.3.0
 */
export interface ReportTotals extends PlayCount {
  /** Active time, with time two games shared counted once, in ms. */
  readonly activeMs: number;
  /** What the games' own times add up to, in ms: `activeMs` and `sharedMs` together. */
  readonly gamesMs: number;
  /** The time counted once here and in full in each game, in ms. */
  readonly sharedMs: number;
  /** Whether some time was measured without being sure, or shared. */
  readonly estimated: boolean;
  /** Whether play went on past a `cut` period's end and how much came before it is an estimate. */
  readonly approximate: boolean;
  /** Days with play. */
  readonly activeDays: number;
  /** The mean session, in ms; null without a session. */
  readonly averageMs: number | null;
  /** The day with the most time; null without play. */
  readonly longestDay: ReportDay | null;
  /** The most days played in a row, inside the period. */
  readonly longestStreak: number;
}

/**
 * What a history says of a period.
 * @since 0.3.0
 */
export interface PeriodReport {
  /** The period asked. */
  readonly period: CalendarPeriod;
  /** What of it the history can speak for. */
  readonly coverage: Coverage;
  /** The totals; null when the coverage is unknown. */
  readonly totals: ReportTotals | null;
  /**
   * What only the sessions kept whole say. Null when it is unknown: for a period only daily
   * totals tell of, or one the history does not cover. With some `folded` sessions in the totals,
   * it speaks for the others alone.
   */
  readonly whole: SessionMeasures | null;
  /** A line per game, most played first. */
  readonly games: readonly ReportGame[];
  /** Every local day covered, up to today, played or not. */
  readonly days: readonly ReportDay[];
  /** The seven days of the week from Sunday; empty when the coverage is unknown. */
  readonly weekdays: readonly ReportWeekday[];
  /** A line per device, most played first. */
  readonly devices: readonly ReportDevice[];
}

/**
 * What a report is computed from.
 * @since 0.3.0
 */
export interface ReportInput extends PlayHistory {
  /** The period to report on. */
  readonly period: CalendarPeriod;
  /** The calendar the period was made with. */
  readonly calendar: Calendar;
  /** Whose play to count; every play when left out. The coverage reads the whole history. */
  readonly scope?: PlayScope;
}

const counted = (plays: readonly Play[]): PlayCount => ({
  activeMs: summed(plays),
  sessions: countOf(plays),
  folded: countOf(plays.filter((p) => p.total)),
});

const mostPlayed = (a: PlayCount, b: PlayCount) => b.activeMs - a.activeMs;

function dayOf(day: number, plays: readonly Play[]): ReportDay {
  const games = new Set(plays.map((p) => p.appId)).size;
  return { ...counted(plays), activeMs: timeOf(plays).activeMs, day, games };
}

function daysOf(plays: readonly Play[], { covered }: Coverage, input: ReportInput): ReportDay[] {
  if (!covered) return [];
  const { period, calendar } = input;
  const first = localDay(covered.from, calendar);
  const last = Math.min(period.lastDay, localDay(calendar.now, calendar));
  const byDay = grouped(plays, (p) => p.day);
  return Array.from({ length: last - first + 1 }, (_, i) =>
    dayOf(first + i, byDay.get(first + i) ?? []),
  );
}

function weekdaysOf(days: readonly ReportDay[]): ReportWeekday[] {
  if (days.length === 0) return [];
  return ([0, 1, 2, 3, 4, 5, 6] as const).map((weekday) => {
    const own = days.filter((d) => weekdayOf(d.day) === weekday);
    const total = (read: (d: ReportDay) => number) => own.reduce((n, d) => n + read(d), 0);
    return {
      weekday,
      days: own.length,
      activeMs: total((d) => d.activeMs),
      sessions: total((d) => d.sessions),
      folded: total((d) => d.folded),
    };
  });
}

function devicesOf(plays: readonly Play[], own: string): ReportDevice[] {
  return [...grouped(plays, (p) => p.device)]
    .map(([device, list]) => {
      const origin = list[0].origin;
      return {
        ...counted(list),
        activeMs: timeOf(list).activeMs,
        device,
        own: device === own,
        ...(origin && { origin }),
      };
    })
    .sort((a, b) => mostPlayed(a, b) || a.device.localeCompare(b.device));
}

const earliest = (plays: readonly Play[]) =>
  plays.reduce((at, p) => Math.min(at, p.start), Number.POSITIVE_INFINITY);

const latest = (plays: readonly Play[]) =>
  plays.reduce((at, p) => Math.max(at, p.end), Number.NEGATIVE_INFINITY);

function gameOf(
  appId: number,
  plays: readonly Play[],
  kept: readonly Play[],
  total: number,
): ReportGame {
  const count = counted(plays);
  const name = plays.find((p) => p.name !== undefined)?.name;
  const sessions = wholeSessions(plays);
  return {
    appId,
    ...(name !== undefined && { name }),
    ...count,
    share: total > 0 ? count.activeMs / total : 0,
    days: new Set(plays.map((p) => p.day)).size,
    lastPlayed: latest(plays),
    medianMs: median(sessions.map((s) => s.activeMs)),
    longestMs: longestOf(sessions)?.activeMs ?? null,
    firstKept: earliest(kept),
    lastKept: latest(kept),
  };
}

function gamesOf(plays: readonly Play[], all: readonly Play[], total: number): ReportGame[] {
  const kept = grouped(all, (p) => p.appId);
  return [...grouped(plays, (p) => p.appId)]
    .map(([appId, own]) => gameOf(appId, own, kept.get(appId) ?? own, total))
    .sort((a, b) => mostPlayed(a, b) || b.lastPlayed - a.lastPlayed || a.appId - b.appId);
}

function longestStreak(days: readonly ReportDay[]): number {
  let longest = 0;
  let run = 0;
  for (const day of days) {
    run = day.sessions > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

const longestDay = (days: readonly ReportDay[]) =>
  days.reduce<ReportDay | null>(
    (longest, d) => (d.activeMs > (longest?.activeMs ?? 0) ? d : longest),
    null,
  );

function totalsOf(
  plays: readonly Play[],
  days: readonly ReportDay[],
): Omit<ReportTotals, "approximate"> {
  const time = timeOf(plays);
  const count = counted(plays);
  return {
    ...count,
    activeMs: time.activeMs,
    gamesMs: count.activeMs,
    sharedMs: time.overlapMs,
    estimated: time.estimated,
    activeDays: days.filter((d) => d.sessions > 0).length,
    averageMs: count.sessions > 0 ? Math.round(count.activeMs / count.sessions) : null,
    longestDay: longestDay(days),
    longestStreak: longestStreak(days),
  };
}

/** Known when the period has a whole session, or no play at all. */
function wholeOf(plays: readonly Play[], calendar: Calendar): SessionMeasures | null {
  const sessions = wholeSessions(plays);
  return sessions.length > 0 || plays.length === 0 ? measuresOf(sessions, calendar) : null;
}

/** The plays a period counts. A cut one is compared with play still going on, so what crosses its
 *  end counts as it stood then. */
function countedIn(plays: readonly Play[], { period, calendar }: ReportInput) {
  const own = within(plays, period, calendar);
  if (!period.cut) return { plays: own, approximate: false };
  return {
    plays: own.map((p) => playUntil(p, period.to)),
    approximate: own.some((p) => splitUnsurely(p, period.to)),
  };
}

/**
 * The report of a period, the running sessions included. In a `cut` period a session that went on
 * past the end counts only up to it.
 * @since 0.3.0
 * @example
 * const read = engine.historyView();
 * if (read) {
 *   const calendar = { now: read.now, tzOffsetMin: systemClock.tzOffsetMin };
 *   const period = periodOf({ unit: "month" }, calendar);
 *   periodReport({ ...read.view, period, calendar }).totals?.activeMs;
 * }
 */
export function periodReport(input: ReportInput): PeriodReport {
  const { period, calendar } = input;
  const all = playsOf(input, calendar);
  const coverage = coverageOf(all, period, calendar);
  const scoped = all.filter(inScope(input.scope ?? {}));
  const { plays, approximate } = countedIn(coverage.covered ? scoped : [], input);
  const days = daysOf(plays, coverage, input);
  const totals = coverage.covered ? { ...totalsOf(plays, days), approximate } : null;
  return {
    period,
    coverage,
    totals,
    whole: totals && wholeOf(plays, calendar),
    games: gamesOf(plays, scoped, totals?.activeMs ?? 0),
    days,
    weekdays: weekdaysOf(days),
    devices: devicesOf(plays, input.device),
  };
}

/**
 * How a report differs from the one of the period before.
 * @since 0.3.0
 */
export interface ReportChange {
  /** The difference in active time, in ms. */
  readonly activeMs: number;
  /** The difference in sessions. */
  readonly sessions: number;
  /** The difference in days played. */
  readonly activeDays: number;
  /** Whether the period before was cut where now is in the current one, still in progress. */
  readonly sameStretch: boolean;
  /**
   * Whether the numbers before are an estimate at the cut: a session with idle time crossed it, or
   * a daily total did, which counts whole.
   */
  readonly approximate: boolean;
}

/**
 * The change from the period before, or null when the history does not cover both whole.
 * @since 0.3.0
 */
export function reportChange(current: PeriodReport, previous: PeriodReport): ReportChange | null {
  const [now, before] = [knownTotals(current), knownTotals(previous)];
  if (!now || !before) return null;
  return {
    activeMs: now.activeMs - before.activeMs,
    sessions: now.sessions - before.sessions,
    activeDays: now.activeDays - before.activeDays,
    sameStretch: previous.period.cut,
    approximate: before.approximate,
  };
}

const knownTotals = ({ coverage, totals }: PeriodReport) =>
  coverage.status === "known" ? totals : null;
