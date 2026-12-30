// Which game of this device a game of a file is. A store's app id is the same everywhere; a
// shortcut's number belongs to the device that made it, so only the user can say which game of
// this one it is.
import { isAppId } from "../sessions/events";
import type { RowGame } from "./rows";

/** The first number a shortcut can have; below it are the store's app ids. */
const FIRST_SHORTCUT = 0x8000_0000;

/**
 * A shortcut of this device's library.
 * @since 0.3.0
 */
export interface LibraryShortcut {
  /** Its number on this device. */
  readonly appId: number;
  /** Its name. */
  readonly name: string;
}

/**
 * A game of a source's file, and which game of this device it is.
 * @since 0.3.0
 */
export interface SourceGame {
  /** The source's own id for it, which tells two games of one name apart. */
  readonly key: string;
  /** Its name there, when the file has one. */
  readonly name?: string;
  /** Its number there, to show for a game with no name. */
  readonly number?: number;
  /** Its app id on this device, or null while nobody said which game it is. */
  readonly appId: number | null;
  /** For a game to link: this device's shortcuts it may be, the likeliest first. None is taken
   *  without the user. */
  readonly suggestions?: readonly number[];
}

const plain = (name: string | undefined) => name?.trim().toLowerCase() ?? "";

/** Whether a shortcut of this device has the file's name for the game: no name is no match. */
const named = (game: RowGame) => {
  const name = plain(game.name);
  return (shortcut: LibraryShortcut) => name !== "" && plain(shortcut.name) === name;
};

/** The shortcuts a game of another device may be: the one of its number, then those of its name. */
function suggested(game: RowGame, shortcuts: readonly LibraryShortcut[]): number[] {
  const sameNumber = shortcuts.filter((s) => s.appId === game.appId);
  const sameName = shortcuts.filter(named(game));
  return [...new Set([...sameNumber, ...sameName].map((s) => s.appId))];
}

/** A shortcut is the same one here only with the same number and the same name. */
const isHere = (game: RowGame, shortcuts: readonly LibraryShortcut[]) =>
  shortcuts.filter(named(game)).some((s) => s.appId === game.appId);

function appIdHere(game: RowGame, shortcuts: readonly LibraryShortcut[]): number | null {
  const { appId } = game;
  if (!isAppId(appId)) return null;
  return appId < FIRST_SHORTCUT || isHere(game, shortcuts) ? appId : null;
}

/**
 * The games of a file against this device's shortcuts. With no shortcuts given, as before the
 * client's library answers, every shortcut of the file is to link.
 */
export function gamesHere(
  games: readonly RowGame[],
  shortcuts: readonly LibraryShortcut[] = [],
): SourceGame[] {
  return games.map((game) => {
    const appId = appIdHere(game, shortcuts);
    return {
      key: game.key,
      ...(game.name && { name: game.name }),
      ...(game.appId !== undefined && { number: game.appId }),
      appId,
      ...(appId === null && { suggestions: suggested(game, shortcuts) }),
    };
  });
}

/** The games of this device that play of a file goes to by a link, the user's or a shortcut's: the
 *  link may have been another before. A store's app id never is. */
export const linkedByHand = (games: readonly SourceGame[]): ReadonlySet<number> =>
  new Set(
    games.flatMap(({ appId, number }) =>
      appId !== null && (appId >= FIRST_SHORTCUT || number !== appId) ? [appId] : [],
    ),
  );

/** The games with the user's links: a game that has its app id keeps it. */
export function linked(
  games: readonly SourceGame[],
  links: Readonly<Record<string, number>>,
): SourceGame[] {
  const pick = (game: SourceGame) => (isAppId(links[game.key]) ? links[game.key] : null);
  return games.map((game) => ({ ...game, appId: game.appId ?? pick(game) }));
}
