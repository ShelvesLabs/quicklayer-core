import type { ShMenuAction } from "@shelveslabs/ui";
import type { ContextCard, Translate } from "../index";
import type { CardActions } from "./card-actions";
import type { PresentationKey } from "./catalogs";

/** What the options button offers for a card's game, without what the edition does not bind. */
export function menuActions(
  card: ContextCard,
  actions: CardActions,
  t: Translate<PresentationKey>,
): ShMenuAction[] {
  const { appId } = card;
  const { openGame, play } = actions;
  const playLabel = t(card.kind === "current" ? "overlay.menu.resume" : "overlay.menu.play");
  const entries: (ShMenuAction | false)[] = [
    { id: "detail", label: t("overlay.menu.detail"), onSelect: () => actions.openDetail(appId) },
    openGame !== undefined && {
      id: "game",
      label: t("overlay.menu.game"),
      onSelect: () => openGame(appId),
    },
    play !== undefined && { id: "play", label: playLabel, onSelect: () => play(appId) },
    { id: "hide", label: t("overlay.menu.hide"), onSelect: () => actions.hide(appId) },
  ];
  return entries.filter((entry) => entry !== false);
}
