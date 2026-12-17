import type { Translate } from "../index";
import type { PresentationKey } from "./catalogs";

/** The client's name for a game, when it knows one. */
export type GameNames = (appId: number) => string | undefined;

/** A game's name: the one its sessions carry, then the client's, then its app id. */
export function gameName(
  game: { readonly appId: number; readonly name?: string },
  t: Translate<PresentationKey>,
  names?: GameNames,
): string {
  return game.name ?? names?.(game.appId) ?? t("overlay.card.unknown-app", { id: game.appId });
}
