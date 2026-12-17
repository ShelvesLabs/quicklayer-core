// What a card does: A opens the game's detail, the options button a menu of what to do with the
// game, and B, or Right at the cards' edge, gives the focus back to the Quick Access menu. How
// the focus comes over from that menu is the edition's: it calls `focusCards()` when the user moves
// left.
import { createShLayerEntry, type ShLayerEntry } from "@shelveslabs/ui/card-layer";

/** What the user can do with a card's game; the edition binds each. */
export interface CardActions {
  /** Opens the game's detail in QuickLayer's statistics. */
  openDetail(appId: number): void;
  /** Opens the game's page in the client; the menu leaves the entry out without it. */
  openGame?(appId: number): void;
  /** Starts the game, or returns to it while it runs; the menu leaves the entry out without it. */
  play?(appId: number): void;
  /** Leaves the game out of the cards; the panel's Cards section brings it back. */
  hide(appId: number): void;
  /** Gives the focus back to the Quick Access menu. */
  onLeave(): void;
}

/** The way in to the cards, shared between the edition and the cards it draws: the UI library's
 *  layer entry, which `focusCards` enters. */
export interface CardsFocus extends ShLayerEntry {
  /** Moves the focus to the first card; false while none is drawn. */
  focusCards(): boolean;
}

/** The way in the edition calls when the user moves left from the Quick Access menu. */
export function createCardsFocus(): CardsFocus {
  const entry = createShLayerEntry();
  return { ...entry, focusCards: entry.enter };
}
