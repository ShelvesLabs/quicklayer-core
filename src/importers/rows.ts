// A file's rows as its importer hands them over: in the file's own words, with nothing decided.
import type { ImportNote } from "./notes";

/**
 * A game in a source's file.
 * @since 0.3.0
 */
export interface RowGame {
  /** The source's own id for it, which tells two games of one name apart. */
  readonly key: string;
  /** Its name there, when the file has one. */
  readonly name?: string;
  /** Its number there, when the file tells one: a store's app id, or a shortcut's number on the
   *  device that made it. */
  readonly appId?: number;
}

/**
 * A session in a source's file.
 * @since 0.3.0
 */
export interface RowSession {
  /** Its game, by the game's `key`. */
  readonly game: string;
  /** Its id in the source, when it has one there. */
  readonly id?: string;
  /** The device it was played on, in the source's own words, when it tells devices apart. */
  readonly device?: string;
  /** When it started, in ms since the epoch, where the file has the instant. */
  readonly start?: number;
  /** When it started by the clock of where it was played, as an ISO 8601 date that names no time
   *  zone. Read only without `start`. */
  readonly localStart?: string;
  /** The time played, in ms; it ended that long after it started. */
  readonly activeMs: number;
}

/**
 * A change the source's user made to a game's total, with no date. A file may hold several of
 * one game.
 * @since 0.3.0
 */
export interface RowTotal {
  /** Its game, by the game's `key`. */
  readonly game: string;
  /** The time it adds, in ms; negative where it takes time back. */
  readonly activeMs: number;
}

/**
 * Entries of a kind the importer does not know.
 * @since 0.3.0
 */
export interface UnknownRows {
  /** How many. */
  readonly count: number;
  /** The time they hold, in ms. */
  readonly activeMs: number;
}

/**
 * Everything an importer took from one file.
 * @since 0.3.0
 */
export interface SourceRows {
  /** When the file was made, in ms since the epoch, when it says. */
  readonly takenAt?: number;
  /** The number of the account its play is of, as the file writes it. */
  readonly account?: string;
  /** The games it names. */
  readonly games: readonly RowGame[];
  /** Its sessions. */
  readonly sessions: readonly RowSession[];
  /** Its changes to totals. */
  readonly totals: readonly RowTotal[];
  /** How many of its entries the importer did not understand. */
  readonly malformed: number;
  /** Its entries of a kind the importer does not know. */
  readonly unknown?: UnknownRows;
  /** What the source has that an import does not carry, and what the user should know of it. */
  readonly notes?: readonly ImportNote[];
}
