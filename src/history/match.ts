// Which entries of an import go in, which are here already and which are in doubt. What is in
// doubt is never added: play counted twice cannot be told from play, and one left out can still
// be brought in. Play recorded by QuickLayer is never the one left out for another source's.
import type { Session } from "../sessions/sessions";
import { exportId, givenIn, hasSession, heldAs, isMarked, sessionMark } from "./ids";
import type { ExportFile, ImportedSession } from "./import";
import { type HeldHistory, type Missing, type MissingScope, missingFrom, restOf } from "./missing";
import { type Correction, type DailyAggregate, dailyKey } from "./records";
import {
  inForce,
  isMade,
  joinRevisions,
  livingRevisions,
  type Revision,
  sessionsOf,
} from "./revisions";
import type { HistoryView } from "./store";
import { otherPlay, type Span, Timelines } from "./timelines";

type Entries = Pick<ExportFile, "sessions" | "daily">;
type Held = Pick<HistoryView, "sessions" | "open" | "daily" | "device" | "revised">;
type Verdict = "added" | "existing" | "doubtful";

export type MatchScope = MissingScope;

/** What an import does to the history, with the ids of the sessions that leave it. */
export interface Change extends Omit<Missing, "unsure"> {
  readonly aside: ReadonlySet<string>;
  /** What the user did to sessions, elsewhere. */
  readonly brought: Brought;
}

/** What a file tells of sessions beyond their entries, and only what is new here. */
interface Brought {
  /** Later times set for sessions the history has. */
  readonly corrections: readonly Correction[];
  readonly revisions: readonly Revision[];
  /** Marks of sessions that are not to come back; those the history has go out. */
  readonly retired: ReadonlySet<string>;
}

const NOTHING: Brought = { corrections: [], revisions: [], retired: new Set() };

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
  /** Sessions going in that are too old to stay whole. */
  readonly folding: number;
  /** Corrections and revisions new here. */
  readonly revised: number;
  /** Sessions here that go out for good because the file says they were deleted. */
  readonly removed: number;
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

const foldingIn = ({ sessions }: Entries, { whole }: MatchScope) =>
  sessions.filter(({ session }) => session.end < whole).length;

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
  settled: ReadonlySet<string>,
): Piles<ImportedSession> {
  const out = piles<ImportedSession>();
  const seen = new Set([...settled, ...held.flatMap((s) => [s.id, twinOf(s)])]);
  const lines = new Timelines(spans);
  const isFolded = foldedDays();
  const verdictOf = (s: Session, span: Span): Verdict => {
    const crossing = lines.crossing(span);
    if (hasSession(seen, s.id) || seen.has(twinOf(s)) || isFolded(s, crossing)) return "existing";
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
  const { excluded = [], observed = [] } = held.revised ?? {};
  // What the user took out is still that play under another name.
  const all = [...held.sessions, ...held.open, ...excluded];
  const spans = spansOf(all, held.daily, held.device);
  const known = [...all, ...observed];
  const plays = matchSessions(recent.sessions, known, spans, settledIn(held));
  const taken = plays.added.map((s) => sessionSpan(s.session, held.device));
  const days = matchDays(recent.daily, held.daily, [...spans, ...taken]);
  const both = (verdict: Verdict) => ({ sessions: plays[verdict], daily: days[verdict] });
  const added = both("added");
  return {
    change: { ...added, dropped: new Set(), aside: new Set(), brought: NOTHING },
    added,
    existing: both("existing"),
    doubtful: both("doubtful"),
    displaced: 0,
    unsure: 0,
    folding: foldingIn(added, scope),
    revised: 0,
    removed: 0,
    tooOld: size(entries) - size(recent),
  };
}

/** The highest number a file says a device gave: in its revisions, the sessions they name, the
 *  marks and the sessions it carries. */
export function lastGiven(file: ExportFile, device: string): number {
  const ids = [
    ...(file.revisions ?? []).flatMap((r) => [r.id, ...sessionsOf(r), ...(r.over ?? [])]),
    ...(file.retired ?? []),
    ...file.sessions.map(({ session }) => session.id),
  ];
  const numbers = ids.map(givenIn).filter((given) => given?.[0] === device);
  return numbers.reduce((last, given) => Math.max(last, given?.[1] ?? 0), 0);
}

/** Full ids of what the history settled, however it reads now, and the marks of what is not to
 *  come back. */
function settledIn({ revised, device }: Held): ReadonlySet<string> {
  if (!revised) return new Set();
  const ids = [...revised.observed, ...revised.excluded].map((s) => exportId(s, device));
  return new Set([...ids, ...revised.retired]);
}

/** The marks of what a file wants gone, but for those the user did something else to here. */
function goneFor(file: ExportFile, { revised, sessions, device }: Held): ReadonlySet<string> {
  const ids = new Set(inForce(revised?.revisions ?? []).flatMap(sessionsOf));
  const here = [...(revised?.observed ?? sessions), ...(revised?.excluded ?? [])];
  const changed = here.filter((s) => ids.has(exportId(s, device)));
  const touched = new Set([...ids, ...changed.map((s) => sessionMark(s, device))]);
  const isOurs = (mark: string) => touched.has(mark) || revised?.retired.has(mark);
  return new Set([...(file.retired ?? [])].filter((mark) => !isOurs(mark)));
}

type Corrected = Required<Omit<ImportedSession, "session">> & Pick<ImportedSession, "session">;

const isCorrected = (s: ImportedSession): s is Corrected =>
  s.correctedMs !== undefined && s.correctedAt !== undefined;

/** The times set later than what the history has for the same sessions. */
function laterCorrections(entries: Entries, held: Held): Correction[] {
  const here = held.revised?.observed ?? held.sessions;
  const setAt = new Map(here.map((s) => [exportId(s, held.device), s.corrected?.at ?? 0]));
  return entries.sessions
    .filter(isCorrected)
    .filter((s) => s.correctedAt > (setAt.get(s.session.id) ?? Number.POSITIVE_INFINITY))
    .map((s) => ({
      sessionId: heldAs(s.session.id, held.device).id,
      activeMs: s.correctedMs,
      at: s.correctedAt,
    }));
}

/** The file's revisions the history lacks and has the sessions for, with those it adds. */
function newRevisions(
  file: ExportFile,
  held: Held,
  added: readonly ImportedSession[],
  retired: ReadonlySet<string>,
): Revision[] {
  if (!file.revisions?.length) return [];
  const here = held.revised?.revisions ?? [];
  const observed = held.revised?.observed ?? held.sessions;
  const ids = [
    ...observed.map((s) => exportId(s, held.device)),
    ...added.map(({ session }) => session.id),
  ];
  const known = new Set(here.map((r) => r.id));
  const out = new Set([...(held.revised?.retired ?? []), ...retired]);
  return livingRevisions(joinRevisions(here, file.revisions), ids, out).filter(
    (r) => !known.has(r.id),
  );
}

const isImported = (item: { readonly origin?: string }) => item.origin !== undefined;

/** The file's entries of another source that cross play the history has from elsewhere, and the
 *  sessions a revision made that come without it and cross any: they may be the same play. */
function crossingOthers(entries: Entries, held: HeldHistory): ReadonlySet<unknown> {
  const spans = spansOf(held.sessions, held.daily, held.device);
  type Item = readonly [item: unknown, span: Span, isSame?: boolean];
  const doubtful = (items: readonly Item[]) => {
    const lines = new Timelines(spans);
    const sorted = [...items].sort(([, a], [, b]) => a.start - b.start);
    return sorted.filter(([, span, isSame]) =>
      lines.crossing(span).some((s) => isSame || otherPlay(s, span)),
    );
  };
  const sessions = entries.sessions
    .filter(({ session: s }) => isImported(s) || isUntold(s.id, held))
    .map((s) => [s, sessionSpan(s.session, held.device), isMade(s.session.id)] as const);
  const days = entries.daily.filter(isImported).map((d) => [d, daySpan(d)] as const);
  return new Set([...doubtful(sessions), ...doubtful(days)].map(([item]) => item));
}

const isUntold = (id: string, held: HeldHistory) =>
  isMade(id) &&
  !hasSession(held.settled, id) &&
  !held.sessions.some((s) => exportId(s, held.device) === id);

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
export function matchFile(entries: ExportFile, held: Held, scope: MatchScope): Matched {
  const recent = kept(entries, scope.oldest);
  const gone = goneFor(entries, held);
  const staying = held.sessions.filter((s) => !isMarked(s, gone, held.device));
  const settled = new Set([...settledIn(held), ...gone]);
  const all = { ...held, settled, sessions: [...staying, ...held.open] };
  const excluded = held.revised?.excluded ?? [];
  const doubted = crossingOthers(recent, { ...all, sessions: [...all.sessions, ...excluded] });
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
  const brought: Brought = {
    corrections: laterCorrections(recent, held),
    revisions: newRevisions(entries, held, missing.sessions, gone),
    retired: gone,
  };
  return {
    change: {
      sessions: missing.sessions,
      daily: [...missing.daily, ...displaced.daily.filter((d) => d.sessions > 0)],
      dropped: new Set([...missing.dropped, ...emptied.map(dailyKey)]),
      aside: displaced.aside,
      brought,
    },
    added,
    existing: split(false),
    doubtful: {
      sessions: recent.sessions.filter((s) => doubted.has(s)),
      daily: recent.daily.filter((d) => doubted.has(d)),
    },
    displaced: displaced.aside.size + displaced.daily.length,
    unsure: missing.unsure,
    folding: foldingIn(added, scope),
    revised: brought.corrections.length + brought.revisions.length,
    removed: held.sessions.length - staying.length,
    tooOld: size(entries) - size(recent),
  };
}
