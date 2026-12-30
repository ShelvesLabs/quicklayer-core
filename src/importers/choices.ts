// What the user chose on the preview, applied to a reading before it is checked again.
import { linked } from "./games";
import type { SourceReading } from "./reading";

/**
 * The user's choices on a preview.
 * @since 0.3.0
 */
export interface ImportChoices {
  /** The account the play is of, for a file that names none. A file's own account stays. */
  readonly account?: string;
  /** The games, by app id, whose total with no date the user leaves out. */
  readonly withoutTotals?: readonly number[];
  /** The games, by app id, whose total in doubt the user brings: without it, one that another
   *  source or another account gave before stays out. */
  readonly withTotals?: readonly number[];
  /** The sessions, by the `key` the check's `edited` gives, that go in beside the one here each
   *  may be: without it they are in doubt and stay out. */
  readonly withEdited?: readonly string[];
  /** Brings no session that began before this instant, in ms since the epoch: for a file with
   *  more play than the history has room for. */
  readonly since?: number;
  /** The game of this device's library the user picked for a game to link, by the game's `key`.
   *  Two games of the file are linked apart, also when they have one name. */
  readonly links?: Readonly<Record<string, number>>;
}

/** The reading as the user's choices leave it. */
export function chosen(reading: SourceReading, choices: ImportChoices): SourceReading {
  const account = reading.account ?? choices.account;
  const games = linked(reading.games, choices.links ?? {});
  return { ...reading, ...(account && { account }), games };
}
