// What the statistics page reads from the history: a period beside the one before it, a day, and one
// game. Each is computed once until the history or the minute changes.
import { useMemo } from "react";
import {
  type Calendar,
  type CalendarPeriod,
  type DayPlay,
  dayPlay,
  dayStart,
  type Engine,
  earlierTime,
  type GameDetail,
  type HistoryView,
  localDay,
  MINUTE,
  type PeriodReport,
  type PeriodSpan,
  type PlayHistory,
  type PlayScope,
  periodOf,
  periodReport,
  previousPeriod,
  type ReportChange,
  type ReportDay,
  type ReportGame,
  reportChange,
  type Session,
  scopedHistory,
  systemClock,
} from "../index";
import type { GameTime } from "./game-detail";
import { useStore } from "./hooks";

/** The history the page shows, with what the user did to it. */
export type ShownHistory = PlayHistory & Pick<HistoryView, "revised" | "notes">;

const NO_HISTORY: ShownHistory = { device: "", sessions: [], open: [], daily: [] };
/** The weeks go from Monday to Sunday. */
const WEEK_START = 1;

/** Whose play is read, with a name that tells one set of games from another. */
export interface StatsScope extends PlayScope {
  readonly group?: string;
}

/** A period's report beside the one before it. */
export interface PeriodReading {
  readonly report: PeriodReport;
  readonly before: PeriodReport;
  /** Null when the two cannot be compared. */
  readonly change: ReportChange | null;
}

/** One history, read at one time. */
export interface StatsReader {
  readonly calendar: Calendar;
  readonly history: ShownHistory;
  period(span: PeriodSpan, scope: StatsScope): PeriodReading;
  /** The days of the whole period before, for a chart that shows days still to come. */
  daysBefore(span: PeriodSpan, scope: StatsScope): readonly ReportDay[];
  /** The sessions kept whole that started in the period. */
  sessions(span: PeriodSpan, scope: StatsScope): readonly Session[];
  day(day: number, scope: StatsScope): DayPlay;
  game(appId: number, span: PeriodSpan, scope: StatsScope): GameDetail;
  gameTime(appId: number, scope: StatsScope): GameTime | null;
}

const keyOf = (span: PeriodSpan, { account, device, group }: StatsScope) =>
  JSON.stringify([span, account === undefined ? "all" : [account], device, group]);

const newestFirst = (a: { readonly start: number }, b: { readonly start: number }) =>
  b.start - a.start;

/** A scope without its set of games: one game's detail is that game's, in the set or not. */
const everyGame = ({ group, games, ...whose }: StatsScope): StatsScope => whose;

/** The history of the scope's account and device. One that began later says nothing of the days
 *  before it, so its periods there read as unknown, never as no play. */
function historyOf(history: ShownHistory, { account, device }: StatsScope): PlayHistory {
  if (account === undefined && device === undefined) return history;
  return scopedHistory(history, { account, device });
}

const summaryOf = ({ share, medianMs, firstKept, lastKept, folded, ...game }: ReportGame) => ({
  ...game,
  longestMs: game.longestMs ?? 0,
});

function firstPlay(history: PlayHistory): number {
  const plays = [...history.sessions, ...history.open, ...history.daily];
  return plays.reduce((first, play) => Math.min(first, play.start), Number.POSITIVE_INFINITY);
}

function gameTime(history: PlayHistory): GameTime | null {
  const plays = [...history.sessions, ...history.open, ...history.daily];
  const earlier = earlierTime(history);
  if (plays.length === 0 && earlier.length === 0) return null;
  const sum = (list: readonly { readonly activeMs: number }[]) =>
    list.reduce((total, { activeMs }) => total + activeMs, 0);
  return {
    keptMs: sum(plays),
    ...(plays.length > 0 && { since: firstPlay(history) }),
    ...(earlier.length > 0 && { earlierMs: sum(earlier) }),
  };
}

/** The readings of a history as it was at `now`. */
export function statsReader(history: ShownHistory, now: number): StatsReader {
  const calendar: Calendar = {
    now,
    tzOffsetMin: systemClock.tzOffsetMin,
    weekStart: WEEK_START,
  };
  const today = localDay(now, calendar);
  const known = new Map<string, unknown>();
  function once<T>(name: string, read: () => T): T {
    if (!known.has(name)) known.set(name, read());
    return known.get(name) as T;
  }
  const report = (period: CalendarPeriod, scope: StatsScope) =>
    periodReport({ ...historyOf(history, scope), calendar, period, scope });

  // An account or a device that began later has nothing to compare with.
  function beganBy(day: number, { account, device }: StatsScope): boolean {
    if (account === undefined && device === undefined) return true;
    return localDay(firstPlay(scopedHistory(history, { account, device })), calendar) <= day;
  }

  function reading(span: PeriodSpan, scope: StatsScope): PeriodReading {
    const own = report(periodOf(span, calendar), scope);
    const before = report(previousPeriod(span, calendar), scope);
    const comparable = beganBy(before.period.firstDay, scope);
    return { report: own, before, change: comparable ? reportChange(own, before) : null };
  }
  const period = (span: PeriodSpan, scope: StatsScope) =>
    once(`period ${keyOf(span, scope)}`, () => reading(span, scope));

  function wholeBefore(span: PeriodSpan, scope: StatsScope): PeriodReport {
    const { report: own, before } = period(span, scope);
    if (!before.period.cut) return before;
    const days = { from: before.period.firstDay, to: own.period.firstDay - 1 };
    return report(periodOf(days, calendar), scope);
  }

  /** The plays that started in the period, as its report counts them. */
  function within<T extends { readonly start: number }>(plays: readonly T[], span: PeriodSpan) {
    const { from, lastDay } = periodOf(span, calendar);
    const end = dayStart(Math.min(lastDay, today) + 1, calendar);
    return plays.filter(({ start }) => start >= from && start < end).sort(newestFirst);
  }

  return {
    calendar,
    history,
    period,
    daysBefore: (span, scope) =>
      once(`before ${keyOf(span, scope)}`, () => wholeBefore(span, scope).days),
    sessions: (span, scope) =>
      once(`sessions ${keyOf(span, scope)}`, () => {
        const { sessions, open } = scopedHistory(history, scope);
        return within([...sessions, ...open], span);
      }),
    day: (day, scope) =>
      once(`day ${keyOf({ unit: "day", day }, scope)}`, () =>
        dayPlay(scopedHistory(history, scope), day, calendar),
      ),
    game(appId, span, scope) {
      const own = scopedHistory(history, { ...scope, games: new Set([appId]) });
      const { games } = period(span, everyGame(scope)).report;
      const line = games.find((game) => game.appId === appId);
      const plays = [...own.sessions, ...own.open];
      const name = [...plays, ...own.daily].find((play) => play.name !== undefined)?.name;
      return {
        appId,
        ...(name !== undefined && { name }),
        device: history.device,
        otherEditions: history.otherEditions,
        sessions: within(plays, span),
        daily: within(own.daily, span),
        game: line ? summaryOf(line) : null,
      };
    },
    gameTime: (appId, scope) =>
      gameTime(scopedHistory(history, { ...scope, games: new Set([appId]) })),
  };
}

/** Reads the engine's history again when it changes, and at each new minute the page draws in. */
export function useStatsReader(engine: Pick<Engine, "state" | "historyView">): StatsReader {
  const { revision, ready } = useStore(engine.state);
  const minute = Math.floor(systemClock.now() / MINUTE);
  return useMemo(() => {
    const read = engine.historyView();
    return statsReader(read?.view ?? NO_HISTORY, read?.now ?? systemClock.now());
  }, [engine, revision, ready, minute]);
}
