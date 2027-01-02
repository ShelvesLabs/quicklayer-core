import type { ShMenuAction } from "@shelveslabs/ui";
import type { ContextCard, Translate } from "../index";
import type { CardActions } from "./card-actions";
import type { PresentationKey } from "./catalogs";
import type { ColumnAction } from "./game-play";

/** The edition's `play`, where it works on the game now. */
const playOf = ({ play, canPlay }: CardActions, appId: number, running: boolean) =>
  canPlay?.(appId, running) === false ? undefined : play;

export function resumeAction(
  { appId, kind }: ContextCard,
  actions: CardActions,
  t: Translate<PresentationKey>,
): ColumnAction | undefined {
  const play = kind === "current" ? playOf(actions, appId, true) : undefined;
  return play && { label: t("overlay.menu.resume"), onSelect: () => play(appId, true) };
}

/** What the options button offers for a card's game, without what the edition does not bind. */
export function menuActions(
  card: ContextCard,
  actions: CardActions,
  t: Translate<PresentationKey>,
): ShMenuAction[] {
  const { appId } = card;
  const { openGame } = actions;
  const running = card.kind === "current";
  const play = playOf(actions, appId, running);
  const playLabel = t(running ? "overlay.menu.resume" : "overlay.menu.play");
  const entries: (ShMenuAction | false)[] = [
    { id: "detail", label: t("overlay.menu.detail"), onSelect: () => actions.openDetail(appId) },
    openGame !== undefined && {
      id: "game",
      label: t("overlay.menu.game"),
      onSelect: () => openGame(appId),
    },
    play !== undefined && { id: "play", label: playLabel, onSelect: () => play(appId, running) },
    { id: "hide", label: t("overlay.menu.hide"), onSelect: () => actions.hide(appId) },
  ];
  return entries.filter((entry) => entry !== false);
}
