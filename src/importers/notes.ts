// What a preview says beside its numbers: each note is a fixed code with what it counts, never a
// text of the file.
import { plainName } from "./names";

/**
 * What a note is about.
 *
 * Whose play the file is: it names no account (`no-account`); its account is not the signed-in
 * one (`other-account`); the history has play of other accounts and none of the file's
 * (`account-unseen`).
 *
 * When it was played: sessions with only a local time were read in the import's time zone
 * (`local-time`).
 *
 * What the source has that is not carried: games in a group (`groups`), games with a rule of
 * their own (`rules`), games marked finished (`finished`). And games the source hides, which
 * will show here (`hidden-there`).
 *
 * What the source brought before and this file no longer has (`gone-there`): sessions edited or
 * deleted there since, with their time and games, which stay here as they came. One edited there
 * may be among the sessions that go in, where its time and its day changed too much to tell it
 * from new play. And how much the
 * source brought of after this file was made (`older-file`): what was edited or deleted there
 * since then comes back as the file has it.
 * @since 0.3.0
 */
export type NoteCode =
  | "no-account"
  | "other-account"
  | "account-unseen"
  | "local-time"
  | "groups"
  | "rules"
  | "finished"
  | "hidden-there"
  | "gone-there"
  | "older-file";

/**
 * One thing an import tells the user before it is confirmed.
 * @since 0.3.0
 */
export interface ImportNote {
  /** What it is about. */
  readonly code: NoteCode;
  /** How many sessions or games it is about. */
  readonly count: number;
  /** The time of those sessions, in ms, where the note tells it. */
  readonly activeMs?: number;
  /** The names of the games it is about, the first {@link MAX_NOTE_NAMES} of them. */
  readonly names?: readonly string[];
  /** The time zone the local times were read in. */
  readonly timeZone?: string;
}

/**
 * The most names one note carries; its `count` still counts them all.
 * @since 0.3.0
 */
export const MAX_NOTE_NAMES = 50;

/**
 * A note about games, by their names; none when there are no such games.
 * @since 0.3.0
 */
export function namedNote(code: NoteCode, names: readonly string[]): ImportNote[] {
  if (names.length === 0) return [];
  return [{ code, count: names.length, names: names.slice(0, MAX_NOTE_NAMES).map(plainName) }];
}
