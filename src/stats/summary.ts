// What the statistics page reads: the session running now and a summary of a period, pure
// functions of the history's view at a time.
import type { DailyAggregate } from "../history/records";
import { totalActiveMs } from "../sessions/sessions";
import type { Session } from "../sessions/sessions";
import { DAY, dayIndex, MINUTE } from "../shared/time";

/** The calendar day of now, or the 7, 30 or 90 days ending today. */
export type StatsPeriod = "today" | "week" | "month" | "quarter";

export const STATS_PERIODS: readonly StatsPeriod[] = ["today", "week", "month", "quarter"];

const DAYS: Readonly<Record<StatsPeriod, number>> = { today: 1, week: 7, month: 30, quarter: 90 };

/** Local calendar days (`dayIndex`), first and last included. */
export interface DayRange {
  readonly from: number;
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

export interface CurrentSession {
  readonly appId: number;
  readonly name?: string;
  readonly start: number;
  readonly activeMs: number;
  readonly uncertainMs: number;
  readonly startUncertain: boolean;
}

export interface GameSummary {
  readonly appId: number;
  readonly name?: string;
  readonly sessions: number;
  readonly activeMs: number;
  readonly days: number;
  readonly lastPlayed: number;
  readonly longestMs: number;
}

export interface PeriodSummary {
  readonly period: StatsPeriod | "range";
  readonly from: number;
  readonly to: number;
  readonly sessions: number;
  readonly activeMs: number;
  readonly overlapMs: number;
  readonly uncertainMs: number;
  readonly games: readonly GameSummary[];
  readonly quality: SummaryQuality;
  readonly asOf: number;
}

export interface SummaryInput {
  readonly sessions: readonly Session[];
  readonly daily?: readonly DailyAggregate[];
  readonly open: readonly Session[];
  readonly now: number;
  readonly tzOffsetMin?: number;
  readonly period: SummarySpan;
}

const later = (latest: Session | null, s: Session) =>
  !latest || s.start > latest.start ? s : latest;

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
  readonly appId: number;
  readonly name?: string;
  readonly device: string;
  readonly sessions: readonly Session[];
  readonly daily: readonly DailyAggregate[];
  readonly game: GameSummary | null;
}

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
