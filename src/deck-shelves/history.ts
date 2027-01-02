// QuickLayer's play over a period as a Deck Shelves history provider: sessions, time, days,
// streaks, hours, devices, the most played games, the longest and the average session and the
// time by month, counted by the local days and months of the query's time zone. What the history
// does not cover is partial or unknown, never zero.
import type {
  AccountScope,
  HistoryMetric,
  HistoryProviderDescriptor,
  HistoryResult,
  HistorySpan,
  HistoryValue,
  PeriodQuery,
  RankEntry,
  SeriesPoint,
} from "@deck-shelves/api";
import { zoneClock } from "@shelveslabs/data";
import type { Engine } from "../engine/engine";
import type { DailyAggregate } from "../history/records";
import type { Session } from "../sessions/sessions";
import { DAY, HOUR, MINUTE } from "../shared/time";
import { deviceOf } from "../stats/plays";
import { type TimePlayed, timePlayed } from "../stats/time-played";
import { revisionChanges } from "./revision";

const PROVIDER = "quicklayer";
const SCOPES: readonly AccountScope[] = ["signed-in", "device"];
const TOP_GAMES = 10;

/** One session, or one daily total, as the period counts it. */
interface Play {
  readonly appId: number;
  readonly start: number;
  readonly activeMs: number;
  readonly sessions: number;
  readonly account?: string;
  readonly device: string;
  /** The source an import brought it from. */
  readonly origin?: string;
  /** The session it is; a daily total has none, and no hours. */
  readonly session?: Session;
  /** The daily total it is. */
  readonly total?: DailyAggregate;
}

/** What one query reads: the plays inside its covered part, that part, their time, and the clock
 *  of its zone. */
interface Reading {
  readonly plays: readonly Play[];
  readonly part: HistorySpan;
  readonly time: TimePlayed;
  readonly dayOf: (at: number) => number;
  readonly hourOf: (at: number) => number;
  /** The local month an instant falls in, as its start and the next one's. */
  readonly monthOf: (at: number) => HistorySpan;
}

/** A metric's value; none where the period has nothing to tell it by. */
type Count = (reading: Reading) => HistoryValue | undefined;

function metric(name: string, displayName: string, kind: HistoryMetric["kind"], unit: string) {
  return {
    id: `${PROVIDER}.${name}`,
    displayName,
    kind,
    unit,
    schemaVersion: 1,
    semantic: `play.${name}`,
    scopes: SCOPES,
  } as HistoryMetric;
}

/**
 * The ten history metrics offered to Deck Shelves: sessions, time played, days played, longest streak, sessions by hour, devices, most played, longest session, average session and time by month.
 */
export const HISTORY_METRICS: readonly HistoryMetric[] = [
  metric("sessions", "Sessions", "count", "sessions"),
  metric("activeTime", "Time played", "duration", "minutes"),
  metric("activeDays", "Days played", "count", "days"),
  metric("longestStreak", "Longest streak", "count", "days"),
  metric("hourOfDay", "Sessions by hour", "distribution", "sessions"),
  metric("devices", "Devices", "count", "devices"),
  metric("topGames", "Most played", "rank", "minutes"),
  metric("longestSession", "Longest session", "duration", "minutes"),
  metric("averageSession", "Average session", "duration", "minutes"),
  metric("monthlyTime", "Time by month", "series", "minutes"),
];

const days = (reading: Reading) => new Set(reading.plays.map((p) => reading.dayOf(p.start)));

function longestRun(sorted: readonly number[]): number {
  let longest = 0;
  let run = 0;
  sorted.forEach((day, at) => {
    run = at > 0 && sorted[at - 1] === day - 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  });
  return longest;
}

function hours(reading: Reading) {
  const counts = Array.from({ length: 24 }, () => 0);
  for (const play of reading.plays) counts[reading.hourOf(play.start)] += play.sessions;
  return counts.map((value, hour) => ({ label: String(hour), value }));
}

function topGames(reading: Reading): RankEntry[] {
  const time = new Map<number, number>();
  for (const play of reading.plays)
    time.set(play.appId, (time.get(play.appId) ?? 0) + play.activeMs);
  return [...time]
    .sort(([a, x], [b, y]) => y - x || a - b)
    .slice(0, TOP_GAMES)
    .map(([appId, ms], at) => ({
      entity: String(appId),
      value: Math.round(ms / MINUTE),
      position: at + 1,
    }));
}

const sessionCount = (reading: Reading) => reading.plays.reduce((n, p) => n + p.sessions, 0);

const minutes = (ms: number) => Math.round(ms / MINUTE);

/** A daily total keeps its longest session too. */
const longestOf = (play: Play) => play.total?.longestMs ?? play.activeMs;

function longestSession(reading: Reading): number | undefined {
  if (reading.plays.length === 0) return undefined;
  return minutes(Math.max(...reading.plays.map(longestOf)));
}

function averageSession(reading: Reading): number | undefined {
  const sessions = sessionCount(reading);
  return sessions > 0 ? minutes(reading.time.activeMs / sessions) : undefined;
}

/** The local months the covered part touches, each cut to it. */
function months(reading: Reading): HistorySpan[] {
  const out: HistorySpan[] = [];
  for (let at = reading.part.from; at < reading.part.to; at = out[out.length - 1].to) {
    const month = reading.monthOf(at);
    out.push({ from: at, to: Math.min(month.to, reading.part.to) });
  }
  return out;
}

/** The time of the plays that start in each month, the empty ones as zero. */
function monthlyTime(reading: Reading): SeriesPoint[] {
  return months(reading).map((month) => {
    const inside = reading.plays.filter((p) => p.start >= month.from && p.start < month.to);
    return { ...month, value: minutes(timeOf(inside).activeMs) };
  });
}

const COUNTS: Readonly<Record<string, Count>> = {
  "quicklayer.sessions": sessionCount,
  "quicklayer.activeTime": (r) => minutes(r.time.activeMs),
  "quicklayer.activeDays": (r) => days(r).size,
  "quicklayer.longestStreak": (r) => longestRun([...days(r)].sort((a, b) => a - b)),
  "quicklayer.hourOfDay": hours,
  // Play brought from another source names that source as its device.
  "quicklayer.devices": (r) => new Set(r.plays.filter((p) => !p.origin).map((p) => p.device)).size,
  "quicklayer.topGames": topGames,
  "quicklayer.longestSession": longestSession,
  "quicklayer.averageSession": averageSession,
  "quicklayer.monthlyTime": monthlyTime,
};

type View = NonNullable<ReturnType<Engine["historyView"]>>;

function playsOf({ view }: View): Play[] {
  const sessions = [...view.sessions, ...view.open].map((s) => ({
    appId: s.appId,
    start: s.start,
    activeMs: s.activeMs,
    sessions: 1,
    account: s.account,
    device: deviceOf(s.device, view),
    origin: s.origin,
    session: s,
  }));
  const daily = view.daily.map((d) => ({ ...d, device: deviceOf(d.device, view), total: d }));
  return [...sessions, ...daily];
}

/** The history's part of a span: from its first day, or its horizon, to now. */
function coveredPart(query: HistorySpan, from: number, now: number): HistorySpan | null {
  const span = { from: Math.max(query.from, from), to: Math.min(query.to, now) };
  return span.from < span.to ? span : null;
}

/** The part of the engine the history provider reads. */
export type ProviderView = Pick<Engine, "state" | "historyView">;

interface Context {
  readonly engine: ProviderView;
  readonly query: PeriodQuery;
  readonly offset: (at: number) => number;
  readonly now: number;
}

function result(id: string, ctx: Context, answer: Partial<HistoryResult>): HistoryResult {
  return {
    id,
    status: "unknown",
    covered: [],
    revision: String(ctx.engine.state.get().revision),
    observedAt: ctx.now,
    provenance: "QuickLayer",
    confidence: "observed",
    ...answer,
  } as HistoryResult;
}

/** Estimated, as the statistics page says, and also where the user set a time by hand. */
const confidence = (time: TimePlayed) =>
  time.estimated || time.corrected ? "estimated" : "observed";

function scoped(plays: readonly Play[], scope: AccountScope, account: string | null) {
  return scope === "device" ? plays : plays.filter((p) => p.account === account);
}

/** Where the history starts counting for a metric: its first local day and its horizon. */
function startOf(ctx: Context, plays: readonly Play[], detailed: boolean): number {
  const state = ctx.engine.state.get();
  const kept = detailed ? state.retentionDays : state.historyDays;
  const first = plays.reduce((least, p) => Math.min(least, p.start), Number.POSITIVE_INFINITY);
  const firstDay = Math.floor((first + ctx.offset(first) * MINUTE) / DAY) * DAY;
  return Math.max(firstDay - ctx.offset(first) * MINUTE, ctx.now - kept * DAY);
}

function answer(id: string, ctx: Context, view: View): HistoryResult {
  const hourly = id === "quicklayer.hourOfDay";
  const plays = playsOf(view).filter((p) => p.session || !hourly);
  if (plays.length === 0) return result(id, ctx, {});
  const part = coveredPart(ctx.query, startOf(ctx, plays, hourly), ctx.now);
  if (!part) return result(id, ctx, {});
  const account = ctx.engine.state.get().account;
  const inside = scoped(plays, ctx.query.scope, account).filter(
    (p) => p.start >= part.from && p.start < part.to,
  );
  const whole = part.from === ctx.query.from && part.to === ctx.query.to;
  const counted = reading(inside, part, ctx.offset);
  const value = COUNTS[id]?.(counted);
  return result(id, ctx, {
    ...(value !== undefined && { status: whole ? "known" : "partial", value }),
    covered: [part],
    confidence: confidence(counted.time),
  });
}

const timeOf = (plays: readonly Play[]) =>
  timePlayed(
    plays.flatMap((p) => p.session ?? []),
    plays.flatMap((p) => p.total ?? []),
  );

/** The instant a local wall time falls on, read in the zone at about that time. */
function instantOf(wall: number, offset: (at: number) => number): number {
  const guess = wall - offset(wall) * MINUTE;
  return wall - offset(guess) * MINUTE;
}

function reading(
  plays: readonly Play[],
  part: HistorySpan,
  offset: (at: number) => number,
): Reading {
  const local = (at: number) => at + offset(at) * MINUTE;
  const monthOf = (at: number) => {
    const day = new Date(local(at));
    const [year, month] = [day.getUTCFullYear(), day.getUTCMonth()];
    const wall = (m: number) => instantOf(Date.UTC(year, m, 1), offset);
    return { from: wall(month), to: wall(month + 1) };
  };
  return {
    plays,
    part,
    time: timeOf(plays),
    dayOf: (at) => Math.floor(local(at) / DAY),
    hourOf: (at) => Math.floor((((local(at) % DAY) + DAY) % DAY) / HOUR),
    monthOf,
  };
}

function resolved(engine: ProviderView, query: PeriodQuery): HistoryResult[] {
  const asked = query.metrics.filter((id) => id in COUNTS);
  const view = engine.historyView();
  const signedOut = query.scope === "signed-in" && engine.state.get().account === null;
  if (!view || signedOut) {
    const ctx = { engine, query, offset: () => 0, now: view?.now ?? 0 };
    return asked.map((id) => result(id, ctx, { status: "unavailable" }));
  }
  // Throws for a zone the runtime does not know.
  const ctx = { engine, query, offset: zoneClock(query.timeZone).offsetMinutes, now: view.now };
  return asked.map((id) => answer(id, ctx, view));
}

function failed(engine: ProviderView, query: PeriodQuery): HistoryResult[] {
  const ctx = { engine, query, offset: () => 0, now: engine.historyView()?.now ?? 0 };
  return query.metrics.map((id) => result(id, ctx, { status: "error" }));
}

/** The history provider over the engine; one call answers every metric asked. */
export function historyProvider(engine: ProviderView): HistoryProviderDescriptor {
  return {
    id: PROVIDER,
    displayName: "QuickLayer",
    metrics: HISTORY_METRICS,
    async resolve(query, signal) {
      if (signal.aborted) return [];
      try {
        return resolved(engine, query);
      } catch {
        return failed(engine, query);
      }
    },
    subscribe: (onChange) => revisionChanges(engine, () => onChange({})),
  };
}
