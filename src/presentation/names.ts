import { createStore, type Store, type Translate } from "../index";
import type { PresentationKey } from "./catalogs";

/** The client's names for games. */
export interface GameNames {
  /** A game's name, undefined when the client has none, null while it is still being read. */
  (appId: number): string | null | undefined;
  /**
   * Changes as each name being read arrives, so the drawings show it.
   * @since 0.3.0
   */
  readonly arrived?: Store<{ readonly count: number }>;
}

/** A game's name: the one its sessions carry, then the client's, then its app id. */
export function gameName(
  game: { readonly appId: number; readonly name?: string },
  t: Translate<PresentationKey>,
  names?: GameNames,
): string {
  return game.name ?? names?.(game.appId) ?? t("overlay.card.unknown-app", { id: game.appId });
}

/**
 * Whether a game's name is on its way: its sessions carry none and the client's is being read.
 * @since 0.3.0
 */
export const nameReading = (
  game: { readonly appId: number; readonly name?: string },
  names?: GameNames,
): boolean => game.name === undefined && names?.(game.appId) === null;

/**
 * Names read once per game by a call that answers later, an empty name being none. A failed read
 * leaves the game without a name.
 * @since 0.3.0
 */
export function readGameNames(
  read: (appId: number) => Promise<string | undefined>,
  onError: (error: unknown) => void,
): GameNames {
  const known = new Map<number, string | null | undefined>();
  const arrived = createStore({ count: 0 });
  const settle = (appId: number, name: string | undefined) => {
    known.set(appId, name || undefined);
    arrived.set({ count: arrived.get().count + 1 });
  };
  const names = (appId: number) => {
    if (known.has(appId)) return known.get(appId);
    known.set(appId, null);
    read(appId).then(
      (name) => settle(appId, name),
      (error) => {
        settle(appId, undefined);
        onError(error);
      },
    );
    return null;
  };
  return Object.assign(names, { arrived });
}
