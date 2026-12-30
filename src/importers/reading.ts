// What an import works with: a file's rows under the rules every source follows, before anything
// is matched or stored.
import type { LeftOutReason } from "../history/plan";
import type { SessionFlags } from "../sessions/sessions";
import { DAY } from "../shared/time";
import { gamesHere, type LibraryShortcut, type SourceGame } from "./games";
import { grouped } from "./grouped";
import type { ImportNote } from "./notes";
import type { SourceRows } from "./rows";
import { type Timed, timed, unrounded } from "./times";

/**
 * One session of a source's file.
 * @since 0.3.0
 */
export interface SourceSession {
  /** Its game, by the game's `key`. */
  readonly game: string;
  /** Its id in the source, when it has one there. */
  readonly id?: string;
  /** The device it was played on, in the source's own words, when it tells devices apart. */
  readonly device?: string;
  /** When it started, in ms since the epoch. */
  readonly start: number;
  /** When it ended, in ms since the epoch; after `start`. */
  readonly end: number;
  /** The time played, in ms. */
  readonly activeMs: number;
  /** Where its time is an estimate. */
  readonly flags?: SessionFlags;
}

/**
 * A game's total with no date in a source's file: every change the file holds for it, summed.
 * @since 0.3.0
 */
export interface SourceTotal {
  /** Its game, by the game's `key`. */
  readonly game: string;
  /** The time, in ms; negative where the source took more back than it gave. */
  readonly activeMs: number;
}

/**
 * Why entries of a file stay out of an import: one of the history's reasons; a kind of entry the
 * importer does not know; a local time with no time zone to read it in; a session of more than a
 * day, which is in doubt for its length alone; the same game at the same time as play the history
 * has; a session from before the date the user chose (`before-since`); or a game nobody linked.
 *
 * Two reasons count sessions that do go in, with the time taken from them: a session longer than
 * the history keeps one goes in at that length (`capped`), and one that ends up to two seconds
 * past the start of the next ends where the next starts (`rounding`).
 * @since 0.3.0
 */
export type StayedOutReason =
  | LeftOutReason
  | "unknown-kind"
  | "unplaced"
  | "too-long"
  | "capped"
  | "rounding"
  | "doubtful"
  | "before-since"
  | "to-link";

/**
 * Entries of a file that stay out of an import, by reason.
 * @since 0.3.0
 */
export interface StayedOut {
  /** Why. */
  readonly reason: StayedOutReason;
  /** How many. */
  readonly count: number;
  /** The time they hold, in ms, where the reason is told with it. */
  readonly activeMs?: number;
}

/**
 * What one file brings: the play it holds, as the file tells it.
 * @since 0.3.0
 */
export interface SourceReading {
  /** The source's id, the same for every file of the program. */
  readonly origin: string;
  /** When the file was made, in ms since the epoch, when it says. */
  readonly takenAt?: number;
  /** The account its play is of, by its id in this history, when the file names one. */
  readonly account?: string;
  /** The time zone its local times were read in, when it has any: the edition keeps it for every
   *  later import before this one is stored. */
  readonly timeZone?: string;
  /** The games it has play of. */
  readonly games: readonly SourceGame[];
  /** Its sessions. */
  readonly sessions: readonly SourceSession[];
  /** Its totals with no date, one for each game that has any. */
  readonly totals: readonly SourceTotal[];
  /** What of it stays out, by reason. */
  readonly leftOut: readonly StayedOut[];
  /** What the user is told of it before confirming. */
  readonly notes: readonly ImportNote[];
}

/** Where a file's play goes, as the edition tells it. */
export interface ReadAs {
  /** The id the edition gave for the file's account; null for none. */
  readonly account: string | null;
  /** The import's time zone, an IANA name, when the edition knows one. */
  readonly timeZone?: string;
  /** This device's shortcuts, once the client's library answered. */
  readonly shortcuts?: readonly LibraryShortcut[];
}

/** One total for each game: its changes summed, in the file's order. */
function totalsOf(rows: SourceRows["totals"]): SourceTotal[] {
  return [...grouped(rows, (row) => row.game)].map(([game, changes]) => ({
    game,
    activeMs: changes.reduce((sum, change) => sum + change.activeMs, 0),
  }));
}

const NO_UNKNOWN = { count: 0, activeMs: 0 };

/** No stretch of play lasts longer: a device sleeps, and a source that splits its rows at
 *  midnight leaves one this long only where it lost count. */
const LONGEST = DAY;

const isTooLong = (s: SourceSession) => s.activeMs > LONGEST;

const timeOf = (sessions: readonly SourceSession[]) =>
  sessions.reduce((sum, s) => sum + s.activeMs, 0);

/** The sessions the rounding shortened, and by how much in all. */
function roundingOf(before: readonly SourceSession[], after: readonly SourceSession[]): StayedOut {
  const count = after.filter((s, i) => s.activeMs < before[i].activeMs).length;
  return { reason: "rounding", count, activeMs: timeOf(before) - timeOf(after) };
}

/** What of the rows stays out before anything is matched. */
function leftOutOf(rows: SourceRows, times: Timed, rounding: StayedOut): StayedOut[] {
  const long = times.sessions.filter(isTooLong);
  const all: StayedOut[] = [
    { reason: "malformed", count: rows.malformed + times.malformed },
    { reason: "unknown-kind", ...(rows.unknown ?? NO_UNKNOWN) },
    { reason: "unplaced", count: times.unplaced },
    { reason: "too-long", count: long.length, activeMs: timeOf(long) },
    rounding,
  ];
  return all.filter((out) => out.count > 0);
}

/** The sessions read by the zone's clock, told with the zone; no note when there are none. */
const clockNotes = (local: number, timeZone: string | undefined): ImportNote[] =>
  local > 0 ? [{ code: "local-time", count: local, timeZone }] : [];

/** A file's rows as a reading. */
export function readingOf(origin: string, rows: SourceRows, as: ReadAs): SourceReading {
  const times = timed(rows.sessions, as.timeZone);
  const kept = times.sessions.filter((s) => !isTooLong(s));
  const sessions = unrounded(kept);
  const local = sessions.filter((s) => s.flags).length;
  return {
    origin,
    ...(rows.takenAt !== undefined && { takenAt: rows.takenAt }),
    ...(as.account && { account: as.account }),
    ...(local > 0 && { timeZone: as.timeZone }),
    games: gamesHere(rows.games, as.shortcuts),
    sessions,
    totals: totalsOf(rows.totals),
    leftOut: leftOutOf(rows, times, roundingOf(kept, sessions)),
    notes: [...clockNotes(local, as.timeZone), ...(rows.notes ?? [])],
  };
}
