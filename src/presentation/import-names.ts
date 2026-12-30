// How the import's page calls a game its file has no name for: as the client's library does, or as
// play here does, and never by its number.
import type { Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";
import type { CheckStep } from "./import-step";
import type { GameNames } from "./names";
import { knownGames } from "./session-games";
import type { ShownHistory } from "./stats-reader";

/** A game by its app id here, with the name its play or its file has. */
export interface PlayedGame {
  readonly appId: number;
  readonly name?: string;
}

export interface ImportNames {
  readonly named: (game: PlayedGame) => string;
  /** A name an importer's note tells, which is the game's number where the file has no name. */
  readonly noted: (text: string) => string;
}

interface Library {
  readonly history: ShownHistory;
  readonly names?: GameNames;
  readonly t: TranslateOf<PresentationKey>;
}

const isNumber = (text: string) => /^\d+$/.test(text);

/** The names for one file: the device's shortcuts and the user's links are read with it. */
export function importNames(
  { play, choices }: CheckStep,
  { history, names, t }: Library,
): ImportNames {
  const { games } = play.reading;
  const played = knownGames(history);
  const inLibrary = (appId: number) =>
    play.shortcuts.find((shortcut) => shortcut.appId === appId)?.name ??
    names?.(appId) ??
    played.find((game) => game.appId === appId)?.name;
  const named = ({ appId, name }: PlayedGame) =>
    name ?? inLibrary(appId) ?? t("import.links.no-name");
  const isName = (text: string) => [...games, ...played].some(({ name }) => name === text);
  /** The app id here a number of a note stands for: a game of the file goes by its own there. */
  const appIdOf = (number: string) => {
    const game = games.find(({ key }) => key === number);
    return game ? (game.appId ?? choices.links?.[number]) : Number(number);
  };
  return {
    named,
    noted(text) {
      if (!isNumber(text) || isName(text)) return text;
      return named({ appId: appIdOf(text) ?? 0 });
    },
  };
}
