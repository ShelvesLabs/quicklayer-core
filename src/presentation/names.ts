import type { Store, Translate } from "../index";
import type { PresentationKey } from "./catalogs";

/** The client's names for games. */
export interface GameNames {
  /** A game's name, undefined when the client has none, null while a card may wait for it. */
  (appId: number): string | null | undefined;
  /**
   * Changes as each name being read arrives, so the drawings show it.
   * @since 0.3.0
   */
  readonly arrived?: Store<{ readonly count: number }>;
  /**
   * Reads again the names still missing, for as long as `may` allows; what is drawn stays until
   * they arrive.
   * @since 0.3.0
   */
  readonly retry?: (may: () => boolean) => Promise<void>;
}

/** A game's name: the one its sessions carry, then the client's, then its app id. */
export function gameName(
  game: { readonly appId: number; readonly name?: string },
  t: Translate<PresentationKey>,
  names?: GameNames,
): string {
  return game.name ?? (names?.(game.appId) || t("overlay.card.unknown-app", { id: game.appId }));
}

/**
 * Whether a game's name is on its way: its sessions carry none and the client's is being read.
 * @since 0.3.0
 */
export const nameReading = (
  game: { readonly appId: number; readonly name?: string },
  names?: GameNames,
): boolean => game.name === undefined && names?.(game.appId) === null;
