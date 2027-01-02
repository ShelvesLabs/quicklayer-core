// What a card does: A opens the game's detail, the options button a menu of what to do with the
// game, and B, or Right at the cards' edge, gives the focus back to the Quick Access menu.

/** What the user can do with a card's game; the edition binds each. */
export interface CardActions {
  /** Opens the game's detail in QuickLayer's statistics. */
  openDetail(appId: number): void;
  /** Opens the game's page in the client; the menu leaves the entry out without it. */
  openGame?(appId: number): void;
  /** Starts the game, or returns to it while it runs; the menu leaves the entry out without it.
   *  `running` is what the card showed: a game that has ended since is not started again. */
  play?(appId: number, running: boolean): void;
  /**
   * Whether `play` works on the game now; the menu leaves the entry out while it does not. Without
   * it, `play` always does.
   * @since 0.3.0
   */
  canPlay?(appId: number, running: boolean): boolean;
  /** Leaves the game out of the cards; the panel's Cards section brings it back. */
  hide(appId: number): void;
  /** Gives the focus back to the Quick Access menu. False when the focus stays on the card, as for
   *  a button held down. */
  // biome-ignore lint/suspicious/noConfusingVoidType: an edition may always leave.
  onLeave(): boolean | void;
}
