// A history's play as the reports count it: one entry per session, the running ones included, and
// one per daily total, each on the local day it started.
import type { DailyAggregate } from "../history/records";
import type { Session } from "../sessions/sessions";
import { type Calendar, localDay } from "./periods";
import { type TimePlayed, timePlayed } from "./time-played";

/**
 * A total another source gave for a game without saying when it was played.
 * @since 0.3.0
 */
export interface EarlierTime {
  /** The game's app id. */
  readonly appId: number;
  /** The account it belongs to, when known. */
  readonly account?: string;
  /** The source it came from, as an opaque id. */
  readonly origin: string;
  /** The total, in ms; negative when the source took time back. */
  readonly activeMs: number;
  /** When the source gave it, in ms since the epoch. */
  readonly at: number;
}

/**
 * What a report reads: a history's view, with the totals that have no date beside it.
 * @since 0.3.0
 */
export interface PlayHistory {
  /** Finished sessions. */
  readonly sessions: readonly Session[];
  /** Sessions running now. */
  readonly open: readonly Session[];
  /** Daily totals of older sessions. */
  readonly daily: readonly DailyAggregate[];
  /** This device's id. */
  readonly device: string;
  /** Totals with no date. No report counts them; {@link earlierTime} gives them. */
  readonly earlier?: readonly EarlierTime[];
}

const totalKey = (t: EarlierTime) => `${t.origin}/${t.account ?? "none"}/${t.appId}`;

/**
 * Each game's earlier time, the newest total of each source and account. It belongs to no period
 * and is never part of a sum of sessions, so it is shown on a line of its own.
 * @since 0.3.0
 */
export function earlierTime(history: Pick<PlayHistory, "earlier">): EarlierTime[] {
  const newest = new Map<string, EarlierTime>();
  for (const total of [...(history.earlier ?? [])].sort((a, b) => a.at - b.at))
    newest.set(totalKey(total), total);
  return [...newest.values()].sort((a, b) => a.appId - b.appId || b.at - a.at);
}

export interface Play {
  readonly appId: number;
  readonly name?: string;
  readonly account?: string;
  readonly device: string;
  readonly origin?: string;
  readonly start: number;
  readonly end: number;
  readonly day: number;
  readonly sessions: number;
  readonly activeMs: number;
  /** The session it is; a daily total has none. */
  readonly session?: Session;
  /** The daily total it is. */
  readonly total?: DailyAggregate;
}

/** Every play of a history. A daily total goes by its first start, whatever zone it was made in. */
export function playsOf(history: PlayHistory, calendar: Calendar): Play[] {
  const day = (start: number) => localDay(start, calendar);
  const sessions = [...history.sessions, ...history.open].map((s) => ({
    ...pickPlay(s),
    device: s.device ?? history.device,
    day: day(s.start),
    sessions: 1,
    session: s,
  }));
  const totals = history.daily.map((d) => ({
    ...pickPlay(d),
    device: d.device,
    day: day(d.start),
    sessions: d.sessions,
    total: d,
  }));
  return [...sessions, ...totals];
}

const pickPlay = (p: Session | DailyAggregate) => ({
  appId: p.appId,
  name: p.name,
  account: p.account,
  origin: p.origin,
  start: p.start,
  end: p.end,
  activeMs: p.activeMs,
});

/** The plays under each key, in the order the keys first come. */
export function grouped<K>(plays: readonly Play[], keyOf: (play: Play) => K): Map<K, Play[]> {
  const groups = new Map<K, Play[]>();
  for (const play of plays) {
    const key = keyOf(play);
    const group = groups.get(key);
    if (group) group.push(play);
    else groups.set(key, [play]);
  }
  return groups;
}

export const wholeSessions = (plays: readonly Play[]) => plays.flatMap((p) => p.session ?? []);

/** The plays' time with what two of them shared counted once. */
export const timeOf = (plays: readonly Play[]): TimePlayed =>
  timePlayed(
    wholeSessions(plays),
    plays.flatMap((p) => p.total ?? []),
  );

export const summed = (plays: readonly Play[]) => plays.reduce((n, p) => n + p.activeMs, 0);

export const countOf = (plays: readonly Play[]) => plays.reduce((n, p) => n + p.sessions, 0);

/** The sessions among them that only a daily total tells. */
export const foldedIn = (plays: readonly Play[]) => countOf(plays.filter((p) => p.total));

/** The middle length, the mean of the two in the middle for an even count; null for none. */
export function median(lengths: readonly number[]): number | null {
  if (lengths.length === 0) return null;
  const sorted = [...lengths].sort((a, b) => a - b);
  const half = sorted.length / 2;
  return Math.round((sorted[Math.ceil(half) - 1] + sorted[Math.floor(half)]) / 2);
}

/** The active time a session had by an instant. The history does not say where in the session its
 *  idle time was, so its play counts as spread evenly from start to end. */
export function activeBy(s: Session, at: number): number {
  if (at <= s.start) return 0;
  if (at >= s.end) return s.activeMs;
  return Math.round((s.activeMs * (at - s.start)) / (s.end - s.start));
}

function sessionUntil(s: Session, at: number): Session {
  const activeMs = activeBy(s, at);
  const part = (ms: number) => Math.round((ms * (at - s.start)) / (s.end - s.start));
  return { ...s, end: at, activeMs, idleMs: part(s.idleMs), uncertainMs: part(s.uncertainMs) };
}

/** A play as it stood at an instant. A daily total stays whole: it has no hours to cut it by. */
export function playUntil(play: Play, at: number): Play {
  if (!play.session || play.end <= at) return play;
  const session = sessionUntil(play.session, at);
  return { ...play, end: at, activeMs: session.activeMs, session };
}

/** Whether how much of a play came before an instant is only an estimate. */
export function splitUnsurely(play: Play, at: number): boolean {
  if (play.end <= at) return false;
  return !play.session || play.activeMs !== play.end - play.start;
}
