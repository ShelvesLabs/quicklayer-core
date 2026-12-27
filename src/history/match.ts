// Which entries of an import go in, which are here already and which are in doubt. What is in
// doubt is never added: play counted twice cannot be told from play, and one left out can still
// be brought in. Play recorded by QuickLayer is never the one left out for another source's.
import type { Session } from "../sessions/sessions";
import type { ExportFile, ImportedSession } from "./import";
import { type HeldHistory, type Missing, type MissingScope, missingFrom, restOf } from "./missing";
import { type DailyAggregate, dailyKey } from "./records";
import type { HistoryView } from "./store";
import { otherPlay, type Span, Timelines } from "./timelines";

type Entries = Pick<ExportFile, "sessions" | "daily">;
type Held = Pick<HistoryView, "sessions" | "open" | "daily" | "device">;
type Verdict = "added" | "existing" | "doubtful";

export type MatchScope = MissingScope;

/** What an import does to the history, with the ids of the sessions that leave it. */
export interface Change extends Omit<Missing, "unsure"> {
  readonly aside: ReadonlySet<string>;
}

/** The entries of an import by what becomes of them. */
export interface Matched {
  readonly change: Change;
  readonly added: Entries;
  readonly existing: Entries;
  readonly doubtful: Entries;
  /** Sessions and days of another source, here until now, that this import puts in doubt. */
  readonly displaced: number;
  /** Entries of either side left out for a fuller part of the same day that does not cover them. */
  readonly unsure: number;
  /** Entries that ended before the oldest day the history keeps. */
  readonly tooOld: number;
}

const sessionSpan = (s: Session, own: string): Span => ({
  ...s,
  device: s.device ?? own,
  folded: false,
});
const daySpan = (d: DailyAggregate): Span => ({ ...d, folded: true });

const byStart = (a: ImportedSession, b: ImportedSession) => a.session.start - b.session.start;

const spansOf = (sessions: readonly Session[], daily: readonly DailyAggregate[], own: string) => [
  ...sessions.map((s) => sessionSpan(s, own)),
  ...daily.map(daySpan),
];

type Piles<T> = Record<Verdict, T[]>;

const piles = <T>(): Piles<T> => ({ added: [], existing: [], doubtful: [] });

const kept = (entries: Entries, oldest: number): Entries => ({
  sessions: entries.sessions.filter(({ session }) => session.end >= oldest),
  daily: entries.daily.filter((d) => d.end >= oldest),
});

const size = (entries: Entries) => entries.sessions.length + entries.daily.length;

const twinOf = (s: Session) =>
  [s.device, s.account, s.appId, s.start, s.corrected?.observedMs ?? s.activeMs].join("/");

/**
 * Tells whether a session was folded in one of its own source's days, which holds it from start
 * to end. A day keeps no ids, so it answers for as many sessions as it counts and no more.
 */
function foldedDays(): (item: Session, crossing: readonly Span[]) => boolean {
  const left = new Map<Span, number>();
  return (item, crossing) => {
    const day = crossing.find(
      (s) => s.folded && s.device === item.device && s.start <= item.start && s.end >= item.end,
    );
    const count = day ? (left.get(day) ?? day.sessions ?? 0) : 0;
    if (day) left.set(day, count - 1);
    return count > 0;
  };
}

/**
 * The sessions of any other source: it may give an edited one another id and may hold another
 * source's play, so one that crosses the same game's play is in doubt.
 */
function matchSessions(
  sessions: readonly ImportedSession[],
  held: readonly Session[],
  spans: readonly Span[],
): Piles<ImportedSession> {
  const out = piles<ImportedSession>();
  const seen = new Set(held.flatMap((s) => [s.id, twinOf(s)]));
  const lines = new Timelines(spans);
  const isFolded = foldedDays();
  const verdictOf = (s: Session, span: Span): Verdict => {
    const crossing = lines.crossing(span);
    if (seen.has(s.id) || seen.has(twinOf(s)) || isFolded(s, crossing)) return "existing";
    return crossing.length > 0 ? "doubtful" : "added";
  };
  for (const each of [...sessions].sort(byStart)) {
    const span = sessionSpan(each.session, "");
    const verdict = verdictOf(each.session, span);
    out[verdict].push(each);
    // Whatever becomes of it, an id counts once in a plan: a folded day keeps none to tell later.
    seen.add(each.session.id);
    if (verdict !== "added") continue;
    seen.add(twinOf(each.session));
    lines.add(span);
  }
  return out;
}

const isWithin = (d: DailyAggregate, known: DailyAggregate) =>
  d.sessions <= known.sessions && d.activeMs <= known.activeMs;

/** The days of any other source: one here already does not grow, and one that crosses the same
 *  game's play is in doubt. */
function matchDays(
  days: readonly DailyAggregate[],
  held: readonly DailyAggregate[],
  spans: readonly Span[],
): Piles<DailyAggregate> {
  const out = piles<DailyAggregate>();
  const known = new Map(held.map((d) => [dailyKey(d), d]));
  const lines = new Timelines(spans);
  const newDay = (d: DailyAggregate): Verdict =>
    lines.crossing(daySpan(d)).length > 0 ? "doubtful" : "added";
  const verdictOf = (d: DailyAggregate): Verdict => {
    const here = known.get(dailyKey(d));
    if (!here) return newDay(d);
    return isWithin(d, here) ? "existing" : "doubtful";
  };
  for (const each of [...days].sort((a, b) => a.start - b.start)) {
    const verdict = verdictOf(each);
    out[verdict].push(each);
    if (verdict !== "added") continue;
    known.set(dailyKey(each), each);
    lines.add(daySpan(each));
  }
  return out;
}

/** The entries of any source but QuickLayer's own file. */
export function matchPlan(entries: Entries, held: Held, scope: MatchScope): Matched {
  const recent = kept(entries, scope.oldest);
  const all = [...held.sessions, ...held.open];
  const spans = spansOf(all, held.daily, held.device);
  const plays = matchSessions(recent.sessions, all, spans);
  const taken = plays.added.map((s) => sessionSpan(s.session, held.device));
  const days = matchDays(recent.daily, held.daily, [...spans, ...taken]);
  const both = (verdict: Verdict) => ({ sessions: plays[verdict], daily: days[verdict] });
  const added = both("added");
  return {
    change: { ...added, dropped: new Set(), aside: new Set() },
    added,
    existing: both("existing"),
    doubtful: both("doubtful"),
    displaced: 0,
    unsure: 0,
    tooOld: size(entries) - size(recent),
  };
}

const isImported = (item: { readonly origin?: string }) => item.origin !== undefined;

/** The file's entries of another source that cross play the history has from elsewhere. */
function crossingOthers(entries: Entries, held: HeldHistory): ReadonlySet<unknown> {
  const spans = spansOf(held.sessions, held.daily, held.device);
  const doubtful = (items: readonly (readonly [unknown, Span])[]) => {
    const lines = new Timelines(spans);
    const sorted = [...items].sort(([, a], [, b]) => a.start - b.start);
    return sorted.filter(([, span]) => lines.crossing(span).some((s) => otherPlay(s, span)));
  };
  const sessions = entries.sessions
    .filter(({ session }) => isImported(session))
    .map((s) => [s, sessionSpan(s.session, held.device)] as const);
  const days = entries.daily.filter(isImported).map((d) => [d, daySpan(d)] as const);
  return new Set([...doubtful(sessions), ...doubtful(days)].map(([item]) => item));
}

/** What of another source leaves the history for the recorded play a file brings: its sessions
 *  at the same time, and as many of a folded day as came in within its hours. */
function displacedBy(arriving: Entries, held: HeldHistory): Pick<Change, "daily" | "aside"> {
  const others = held.sessions.filter(isImported);
  const folded = held.daily.filter(isImported);
  if (others.length + folded.length === 0) return { daily: [], aside: new Set() };
  const sessions = arriving.sessions.map((s) => s.session).filter((s) => !isImported(s));
  const days = arriving.daily.filter((d) => !isImported(d));
  const lines = () => new Timelines(spansOf(sessions, days, held.device));
  const [ofSessions, ofDays] = [lines(), lines()];
  const aside = [...others]
    .sort((a, b) => a.start - b.start)
    .filter((s) => ofSessions.crossing(sessionSpan(s, held.device)).length > 0);
  const daily = [...folded]
    .sort((a, b) => a.start - b.start)
    .flatMap((d) => {
      const crossing = ofDays.crossing(daySpan(d));
      // A day with nothing left to tell goes out whole.
      const [left] = restOf(d, crossing).filter((rest) => rest.activeMs > 0);
      return crossing.length > 0 ? [left ?? { ...d, sessions: 0 }] : [];
    });
  return { daily, aside: new Set(aside.map((s) => s.id)) };
}

/**
 * The entries of QuickLayer's own file. Its ids are the sessions' own, so an id or a folded day
 * settles a repeat, and only another source's play can be the same play under another id.
 */
export function matchFile(entries: Entries, held: Held, scope: MatchScope): Matched {
  const recent = kept(entries, scope.oldest);
  const all = { ...held, sessions: [...held.sessions, ...held.open] };
  const doubted = crossingOthers(recent, all);
  const clear = {
    sessions: recent.sessions.filter((s) => !doubted.has(s)),
    daily: recent.daily.filter((d) => !doubted.has(d)),
  };
  const missing = missingFrom(clear, all, scope);
  const [sessions, days] = [new Set(missing.sessions), new Set(missing.daily.map(dailyKey))];
  const split = (goesIn: boolean) => ({
    sessions: clear.sessions.filter((s) => sessions.has(s) === goesIn),
    daily: clear.daily.filter((d) => days.has(dailyKey(d)) === goesIn),
  });
  const added = split(true);
  const displaced = displacedBy(added, all);
  const emptied = displaced.daily.filter((d) => d.sessions === 0);
  return {
    change: {
      sessions: missing.sessions,
      daily: [...missing.daily, ...displaced.daily.filter((d) => d.sessions > 0)],
      dropped: new Set([...missing.dropped, ...emptied.map(dailyKey)]),
      aside: displaced.aside,
    },
    added,
    existing: split(false),
    doubtful: {
      sessions: recent.sessions.filter((s) => doubted.has(s)),
      daily: recent.daily.filter((d) => doubted.has(d)),
    },
    displaced: displaced.aside.size + displaced.daily.length,
    unsure: missing.unsure,
    tooOld: size(entries) - size(recent),
  };
}
