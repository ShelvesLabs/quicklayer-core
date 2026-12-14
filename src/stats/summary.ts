// What the statistics page reads: the session running now and a summary of a period, pure
// functions of the history's view at a time.
import type { DailyAggregate } from "../history/records";
import { totalActiveMs } from "../sessions/sessions";
import type { Session } from "../sessions/sessions";
import { DAY, dayIndex, MINUTE } from "../shared/time";

/** The calendar day of now, or the 7, 30 or 90 days ending today. */
export type StatsPeriod = "today" | "week" | "month" | "quarter";

/** The fixed periods, shortest first. */
export const STATS_PERIODS: readonly StatsPeriod[] = ["today", "week", "month", "quarter"];

const DAYS: Readonly<Record<StatsPeriod, number>> = { today: 1, week: 7, month: 30, quarter: 90 };

/** Local calendar days (`dayIndex`), first and last included. */
export interface DayRange {
  /** The first day. */
  readonly from: number;
  /** The last day. */
  readonly to: number;
}

/** What a summary covers: a fixed period ending today, or a chosen range of days. */
export type SummarySpan = StatsPeriod | DayRange;

function dayRange(span: SummarySpan, now: number, tzOffsetMin: number): DayRange {
  if (typeof span !== "string") return span;
  const today = dayIndex(now, tzOffsetMin);
  return { from: today - DAYS[span] + 1, to: today };
}

/** Exact when every session of the period was measured whole; estimated when any carries
 *  uncertain time or a flag, or when two games ran at once. */
export type SummaryQuality = "exact" | "estimated";

/** The game running now. */
export interface CurrentSession {
  /** The game's app id. */
  readonly appId: number;
  /** The game's name, when known. */
  readonly name?: string;
  /** When it started, in ms since the epoch. */
  readonly start: number;
  /** Time played so far, in ms. */
  readonly activeMs: number;
  /** Part of it measured without being sure, in ms. */
  readonly uncertainMs: number;
  /** True when the game was already running at the first read. */
  readonly startUncertain: boolean;
}

/** One game's line in a summary. */
export interface GameSummary {
  /** The game's app id. */
  readonly appId: number;
  /** The game's name, when known. */
  readonly name?: string;
  /** Sessions in the span. */
  readonly sessions: number;
  /** Active time in the span, in ms. */
  readonly activeMs: number;
  /** Days played in the span. */
  readonly days: number;
  /** When it was last played, in ms since the epoch. */
  readonly lastPlayed: number;
  /** The longest session, in ms. */
  readonly longestMs: number;
}

/** The play of a span: totals and a line per game, most played first. */
export interface PeriodSummary {
  /** The fixed period, or `range` for chosen days. */
  readonly period: StatsPeriod | "range";
  /** The span's first instant, in ms since the epoch. */
  readonly from: number;
  /** Its last instant, no later than now. */
  readonly to: number;
  /** Sessions in the span. */
  readonly sessions: number;
  /** Active time, with time two games shared counted once, in ms. */
  readonly activeMs: number;
  /** Time two games ran at once, in ms. */
  readonly overlapMs: number;
  /** Part of the time measured without being sure, in ms. */
  readonly uncertainMs: number;
  /** A line per game. */
  readonly games: readonly GameSummary[];
  /** Whether the totals are exact or estimated. */
  readonly quality: SummaryQuality;
  /** When it was computed, in ms since the epoch. */
  readonly asOf: number;
}

/** What a summary is computed from. */
export interface SummaryInput {
  /** Finished sessions. */
  readonly sessions: readonly Session[];
  /** Daily totals of older sessions. */
  readonly daily?: readonly DailyAggregate[];
  /** Sessions running now. */
  readonly open: readonly Session[];
  /** The time to compute at, in ms since the epoch. */
  readonly now: number;
  /** The time zone offset in minutes, as `Date#getTimezoneOffset` gives it. Defaults to 0. */
  readonly tzOffsetMin?: number;
  /** The span to cover. */
  readonly period: SummarySpan;
}

const later = (latest: Session | null, s: Session) =>
  !latest || s.start > latest.start ? s : latest;

/** The latest of the running sessions, or null when none runs. */
export function currentSession(open: readonly Session[]): CurrentSession | null {
  const latest = open.reduce(later, null);
  if (!latest) return null;
  return {
    appId: latest.appId,
    ...(latest.name !== undefined ? { name: latest.name } : {}),
    start: latest.start,
    activeMs: latest.activeMs,
    uncertainMs: latest.uncertainMs,
    startUncertain: latest.flags.startUncertain === true,
  };
}

/** A summary of a span with no play, with its dates filled in. */
export function emptySummary(span: SummarySpan, now: number, tzOffsetMin = 0): PeriodSummary {
  const days = dayRange(span, now, tzOffsetMin);
  const toDay = Math.min(days.to, dayIndex(now, tzOffsetMin));
  return {
    period: typeof span === "string" ? span : "range",
    from: days.from * DAY + tzOffsetMin * MINUTE,
    to: Math.min(now, (toDay + 1) * DAY + tzOffsetMin * MINUTE),
    sessions: 0,
    activeMs: 0,
    overlapMs: 0,
    uncertainMs: 0,
    games: [],
    quality: "exact",
    asOf: now,
  };
}

interface Acc {
  readonly appId: number;
  name?: string;
  sessions: number;
  activeMs: number;
  readonly days: Set<number>;
  lastPlayed: number;
  longestMs: number;
}

interface Entry {
  readonly appId: number;
  readonly name?: string;
  readonly day: number;
  readonly end: number;
  readonly sessions: number;
  readonly activeMs: number;
  readonly longestMs: number;
}

function uncertain(s: Session): boolean {
  if (s.corrected) return false;
  const f = s.flags;
  return (
    s.uncertainMs > 0 ||
    f.startUncertain === true ||
    f.endUncertain === true ||
    f.capped === true ||
    f.clockAdjusted === true ||
    f.suspendUncertain === true
  );
}

function addGame(games: Map<number, Acc>, e: Entry): void {
  const game: Acc = games.get(e.appId) ?? {
    appId: e.appId,
    sessions: 0,
    activeMs: 0,
    days: new Set<number>(),
    lastPlayed: e.end,
    longestMs: 0,
  };
  game.name ??= e.name;
  game.sessions += e.sessions;
  game.activeMs += e.activeMs;
  game.days.add(e.day);
  game.lastPlayed = Math.max(game.lastPlayed, e.end);
  game.longestMs = Math.max(game.longestMs, e.longestMs);
  games.set(e.appId, game);
}

function inSpan(input: SummaryInput) {
  const tz = input.tzOffsetMin ?? 0;
  const { from, to } = dayRange(input.period, input.now, tz);
  const inPeriod = (day: number) => day >= from && day <= to;
  return {
    sessions: [...input.sessions, ...input.open].filter((s) => inPeriod(dayIndex(s.start, tz))),
    daily: (input.daily ?? []).filter((d) => inPeriod(d.day)),
  };
}

/** The period's summary: the sessions (the open ones included) and the daily aggregates whose
 *  calendar day of start falls in the period. */
export function summarize(input: SummaryInput): PeriodSummary {
  const tz = input.tzOffsetMin ?? 0;
  const base = emptySummary(input.period, input.now, tz);
  const { sessions, daily } = inSpan(input);
  const games = new Map<number, Acc>();
  for (const s of sessions)
    addGame(games, {
      appId: s.appId,
      name: s.name,
      day: dayIndex(s.start, tz),
      end: s.end,
      sessions: 1,
      activeMs: s.activeMs,
      longestMs: s.activeMs,
    });
  for (const d of daily)
    addGame(games, {
      appId: d.appId,
      name: d.name,
      day: d.day,
      end: d.end,
      sessions: d.sessions,
      activeMs: d.activeMs,
      longestMs: d.longestMs,
    });
  const total = totalActiveMs(sessions);
  const folded = daily.reduce((sum, d) => sum + d.activeMs, 0);
  const uncertainMs = sessions.reduce((sum, s) => sum + s.uncertainMs, 0);
  const estimated = total.overlapMs > 0 || sessions.some(uncertain);
  return {
    ...base,
    sessions: sessions.length + daily.reduce((sum, d) => sum + d.sessions, 0),
    activeMs: total.activeMs + folded,
    overlapMs: total.overlapMs,
    uncertainMs,
    games: [...games.values()]
      .map(({ days, ...game }) => ({ ...game, days: days.size }))
      .sort((a, b) => b.activeMs - a.activeMs || b.lastPlayed - a.lastPlayed || a.appId - b.appId),
    quality: estimated ? "estimated" : "exact",
  };
}

/** One game in a period: its sessions and folded days, newest first, and its line of the summary. */
export interface GameDetail {
  /** The game's app id. */
  readonly appId: number;
  /** The game's name, when known. */
  readonly name?: string;
  /** This device's id. */
  readonly device: string;
  /** Its sessions in the span, newest first. */
  readonly sessions: readonly Session[];
  /** Its folded days in the span, newest first. */
  readonly daily: readonly DailyAggregate[];
  /** Its line of the summary; null when it was not played in the span. */
  readonly game: GameSummary | null;
}

/** One game's sessions and folded days in the input's span; `device` is this device's id. */
export function gameDetail(input: SummaryInput & { device: string }, appId: number): GameDetail {
  const { sessions, daily } = inSpan(input);
  const newest = <T extends { appId: number; start: number }>(list: readonly T[]) =>
    list.filter((x) => x.appId === appId).sort((a, b) => b.start - a.start);
  const game = summarize(input).games.find((g) => g.appId === appId) ?? null;
  return {
    appId,
    ...(game?.name !== undefined ? { name: game.name } : {}),
    device: input.device,
    sessions: newest(sessions),
    daily: newest(daily),
    game,
  };
}
