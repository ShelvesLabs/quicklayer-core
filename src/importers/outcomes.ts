// What the history makes of each session of a game, kept by session: an import tells from it how
// much time goes in and how much stays out, which the history's own count does not say.
import type { ImportedSession } from "../history/import";
import { type Matched, type MatchScope, matchPlan } from "../history/match";
import { readPlan } from "../history/plan";
import type { ImportCounts } from "../history/preview";
import type { HistoryView } from "../history/store";
import type { DatedPlan } from "./plan";

type Planned = DatedPlan["sessions"][number];

/**
 * A file's time by what becomes of it, in ms. The four add up to the time the file has.
 * @since 0.3.0
 */
export interface ImportTimes {
  /** The time that goes in: of each session added, no more than the longest the history keeps. */
  readonly added: number;
  /** The time of the sessions that are here already. */
  readonly existing: number;
  /** The time of the sessions in doubt. */
  readonly doubtful: number;
  /** The rest, which stays out: what is cut from a session longer than the history keeps one, and
   *  the sessions older than it keeps, ending after now or that do not check. */
  readonly out: number;
}

/** Sessions, and time of theirs, in ms. */
export interface Tally {
  readonly count: number;
  readonly activeMs: number;
}

/** One game's sessions as the history counts them. */
export interface GameOutcome {
  readonly counts: ImportCounts;
  readonly time: ImportTimes;
  /** The sessions that go in cut to the longest the history keeps, and the time cut from them. */
  readonly capped: Tally;
  /** The time of the sessions older than the history keeps. */
  readonly tooOldMs: number;
}

type Verdict = keyof ImportCounts | "too-old" | "unread";

/** What becomes of one session: the file's time for it, and how much of that goes in. */
interface Told {
  readonly planned: Planned;
  readonly verdict: Verdict;
  readonly fileMs: number;
  readonly addedMs: number;
}

const PILES = ["added", "existing", "doubtful"] as const;

/** The pile each entry went to; one in none is older than the history keeps. */
function verdictsOf(matched: Matched): (entry: ImportedSession) => Verdict {
  const known = new Map<ImportedSession, Verdict>();
  for (const pile of PILES) for (const entry of matched[pile].sessions) known.set(entry, pile);
  return (entry) => known.get(entry) ?? "too-old";
}

const isThat = (entry: ImportedSession | undefined, s: Planned): entry is ImportedSession =>
  entry !== undefined && entry.session.start === s.start && entry.session.end === s.end;

/** Each session beside the entry the history read it as, in the plan's order; null for one it
 *  did not take. */
function paired(sessions: readonly Planned[], read: readonly ImportedSession[]) {
  let next = 0;
  return sessions.map((planned) => {
    const entry = read[next];
    const taken = isThat(entry, planned) ? entry : null;
    if (taken) next += 1;
    return { planned, entry: taken };
  });
}

const fileMs = (told: readonly Told[]) => told.reduce((sum, t) => sum + t.fileMs, 0);
const addedMs = (told: readonly Told[]) => told.reduce((sum, t) => sum + t.addedMs, 0);

function outcomeOf(told: readonly Told[]): GameOutcome {
  const of = (verdict: Verdict) => told.filter((t) => t.verdict === verdict);
  const [added, existing, doubtful] = PILES.map(of);
  const cut = added.filter((t) => t.addedMs < t.fileMs);
  const time = { added: addedMs(added), existing: fileMs(existing), doubtful: fileMs(doubtful) };
  return {
    counts: { added: added.length, existing: existing.length, doubtful: doubtful.length },
    time: { ...time, out: fileMs(told) - time.added - time.existing - time.doubtful },
    capped: { count: cut.length, activeMs: fileMs(cut) - addedMs(cut) },
    tooOldMs: fileMs(of("too-old")),
  };
}

/** When the history matches, and how far back. */
export interface Asked extends MatchScope {
  readonly now: number;
}

/** Each session matched against the records given, in the plan's order. */
function matched(
  origin: string,
  sessions: readonly Planned[],
  view: HistoryView,
  asked: Asked,
): Told[] {
  const read = readPlan({ origin, sessions, days: [], totals: [], leftOut: [] }, asked.now);
  const entries = typeof read === "string" ? [] : read.file.sessions;
  const verdictOf = verdictsOf(matchPlan({ sessions: entries, daily: [] }, view, asked));
  return paired(sessions, entries).map(({ planned, entry }): Told => {
    const verdict = entry ? verdictOf(entry) : "unread";
    const goesIn = verdict === "added" && entry !== null;
    const addedMs = goesIn ? entry.session.activeMs : 0;
    return { planned, verdict, fileMs: planned.activeMs, addedMs };
  });
}

/**
 * What the history makes of one game's sessions, matched against the records given: its count,
 * and the time behind each number.
 */
export const gameOutcome = (
  origin: string,
  sessions: readonly Planned[],
  view: HistoryView,
  asked: Asked,
): GameOutcome => outcomeOf(matched(origin, sessions, view, asked));

/** A plan's sessions once the ones that began before a date are not to go in. */
export interface Recent {
  /** The sessions still handed to the history: the later ones, and the earlier it has already or
   *  leaves out by itself. */
  readonly sessions: readonly Planned[];
  /** The earlier ones that would have gone in. */
  readonly skipped: readonly Planned[];
  /** The earlier ones in doubt. */
  readonly doubtful: readonly Planned[];
}

/** Takes out of a plan what would go in from before `since`. */
export function recentOf(
  { origin, sessions }: DatedPlan,
  since: number,
  view: HistoryView,
  asked: Asked,
): Recent {
  const earlier = sessions.filter((s) => s.start < since);
  const told = matched(origin, earlier, view, asked);
  const of = (verdict: Verdict) => told.filter((t) => t.verdict === verdict).map((t) => t.planned);
  const [skipped, doubtful] = [of("added"), of("doubtful")];
  const out = new Set([...skipped, ...doubtful]);
  return { sessions: sessions.filter((s) => !out.has(s)), skipped, doubtful };
}

const plus = (a: Tally, b: Tally): Tally => ({
  count: a.count + b.count,
  activeMs: a.activeMs + b.activeMs,
});

/** The times of several games, summed. */
export function timesOf(times: readonly ImportTimes[]): ImportTimes {
  const sum = (key: keyof ImportTimes) => times.reduce((ms, time) => ms + time[key], 0);
  return {
    added: sum("added"),
    existing: sum("existing"),
    doubtful: sum("doubtful"),
    out: sum("out"),
  };
}

/** What several games leave out with their time told: the cut and the too old. */
export function leftWithTime(outcomes: readonly GameOutcome[]) {
  return {
    capped: outcomes.map((o) => o.capped).reduce(plus, { count: 0, activeMs: 0 }),
    tooOldMs: outcomes.reduce((ms, o) => ms + o.tooOldMs, 0),
  };
}
