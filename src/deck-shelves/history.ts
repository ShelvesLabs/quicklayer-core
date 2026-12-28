// QuickLayer's play over a period as a Deck Shelves history provider: sessions, time, days,
// streaks, hours, devices and the most played games, counted by the local days of the query's
// time zone. What the history does not cover is partial or unknown, never zero.
import type {
  AccountScope,
  HistoryMetric,
  HistoryProviderDescriptor,
  HistoryResult,
  HistorySpan,
  HistoryValue,
  PeriodQuery,
  RankEntry,
} from "@deck-shelves/api";
import { zoneClock } from "@shelveslabs/data";
import type { Engine } from "../engine/engine";
import type { DailyAggregate } from "../history/records";
import type { Session } from "../sessions/sessions";
import { DAY, HOUR, MINUTE } from "../shared/time";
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

/** What one query reads: the plays inside its covered part, their time, and the clock of its
 *  zone. */
interface Reading {
  readonly plays: readonly Play[];
  readonly time: TimePlayed;
  readonly dayOf: (at: number) => number;
  readonly hourOf: (at: number) => number;
}

type Count = (reading: Reading) => HistoryValue;

function metric(name: string, displayName: string, kind: HistoryMetric["kind"], unit: string) {
  return {
    id: `${PROVIDER}.${name}`,
    displayName,
    kind,
    unit,
    schemaVersion: 1,
    ...(name !== "topGames" && { semantic: `play.${name}` }),
    scopes: SCOPES,
  } as HistoryMetric;
}

/**
 * The seven history metrics offered to Deck Shelves: sessions, time played, days played, longest streak, sessions by hour, devices and most played.
 */
export const HISTORY_METRICS: readonly HistoryMetric[] = [
  metric("sessions", "Sessions", "count", "sessions"),
  metric("activeTime", "Time played", "duration", "minutes"),
  metric("activeDays", "Days played", "count", "days"),
  metric("longestStreak", "Longest streak", "count", "days"),
  metric("hourOfDay", "Sessions by hour", "distribution", "sessions"),
  metric("devices", "Devices", "count", "devices"),
  metric("topGames", "Most played", "rank", "minutes"),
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

const COUNTS: Readonly<Record<string, Count>> = {
  "quicklayer.sessions": (r) => r.plays.reduce((n, p) => n + p.sessions, 0),
  "quicklayer.activeTime": (r) => Math.round(r.time.activeMs / MINUTE),
  "quicklayer.activeDays": (r) => days(r).size,
  "quicklayer.longestStreak": (r) => longestRun([...days(r)].sort((a, b) => a - b)),
  "quicklayer.hourOfDay": hours,
  // Play brought from another source names that source as its device.
  "quicklayer.devices": (r) => new Set(r.plays.filter((p) => !p.origin).map((p) => p.device)).size,
  "quicklayer.topGames": topGames,
};

type View = NonNullable<ReturnType<Engine["historyView"]>>;

function playsOf({ view }: View): Play[] {
  const sessions = [...view.sessions, ...view.open].map((s) => ({
    appId: s.appId,
    start: s.start,
    activeMs: s.activeMs,
    sessions: 1,
    account: s.account,
    device: s.device ?? view.device,
    origin: s.origin,
    session: s,
  }));
  const daily = view.daily.map((d) => ({ ...d, total: d }));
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
  const counted = reading(inside, ctx.offset);
  return result(id, ctx, {
    status: whole ? "known" : "partial",
    value: COUNTS[id]?.(counted),
    covered: [part],
    confidence: confidence(counted.time),
  });
}

function reading(plays: readonly Play[], offset: (at: number) => number): Reading {
  const local = (at: number) => at + offset(at) * MINUTE;
  return {
    plays,
    time: timePlayed(
      plays.flatMap((p) => p.session ?? []),
      plays.flatMap((p) => p.total ?? []),
    ),
    dayOf: (at) => Math.floor(local(at) / DAY),
    hourOf: (at) => Math.floor((((local(at) % DAY) + DAY) % DAY) / HOUR),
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
