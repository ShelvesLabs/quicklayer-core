// A card the user can reach: A opens the game's detail, the options button a menu of what to do
// with the game, and Right or B give the focus back to the Quick Access menu. How the focus comes
// over from that menu is the edition's: it calls `focusCards()` when the user moves left.
import {
  focusElement,
  type ShDirection,
  ShFocusable,
  type ShMenuAction,
  useSh,
  useShActionMenu,
} from "@shelveslabs/ui";
import { type ReactNode, useCallback, useEffect, useRef } from "react";
import type { ContextCard, Translate } from "../index";
import type { PresentationKey } from "./catalogs";

/** What the user can do with a card's game; the edition binds each. */
export interface CardActions {
  /** Opens the game's detail in QuickLayer's statistics. */
  openDetail(appId: number): void;
  /** Opens the game's page in the client; the menu leaves the entry out without it. */
  openGame?(appId: number): void;
  /** Starts the game, or goes back to it while it runs; the menu leaves the entry out without it. */
  play?(appId: number): void;
  /** Leaves the game out of the cards; the panel's Cards section brings it back. */
  hide(appId: number): void;
  /** Gives the focus back to the Quick Access menu. */
  onLeave(): void;
}

/** The way in to the cards, shared between the edition and the cards it draws. */
export interface CardsFocus {
  /** Moves the focus to the first card; false while none is drawn. */
  focusCards(): boolean;
  /** Set by the cards: how the first one takes the focus, or null once it is gone. */
  hold(take: (() => boolean) | null): void;
}

/** The way in the edition calls when the user moves left from the Quick Access menu. */
export function createCardsFocus(): CardsFocus {
  let take: (() => boolean) | null = null;
  return {
    focusCards: () => take?.() ?? false,
    hold(next) {
      take = next;
    },
  };
}

function menuActions(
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

/** Hands the first card's way in to `focus` while it is drawn. */
function useFirstStop(focus: CardsFocus | undefined, first: boolean) {
  const { ui } = useSh();
  const element = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!focus || !first) return;
    focus.hold(() => focusElement(ui, element.current));
    return () => focus.hold(null);
  }, [focus, first, ui]);
  return element;
}

// Right goes back to the menu beside the cards; the other directions move among them.
function leavesRight(dir: ShDirection, actions: CardActions): boolean {
  if (dir !== "right") return false;
  actions.onLeave();
  return true;
}

/** What a card stop needs. */
export interface CardStopProps {
  readonly card: ContextCard;
  readonly actions: CardActions;
  /** The game's name, the menu's title. */
  readonly title: string;
  readonly className: string;
  readonly focus?: CardsFocus;
  /** The first card, which `focusCards()` reaches. */
  readonly first: boolean;
  readonly t: Translate<PresentationKey>;
  readonly children: ReactNode;
}

/** The card as one focus stop on the overlay card's own surface. */
export function CardStop(props: CardStopProps) {
  const { card, actions, t } = props;
  const menu = useShActionMenu({ actions: menuActions(card, actions, t), menuTitle: props.title });
  const first = useFirstStop(props.focus, props.first);
  const { triggerRef } = menu;
  const elementRef = useCallback(
    (element: HTMLElement | null) => {
      first.current = element;
      triggerRef.current = element;
    },
    [first, triggerRef],
  );
  return (
    <>
      <ShFocusable
        className={`sh-overlay-card ${props.className}`}
        focusable
        elementRef={elementRef}
        onActivate={() => actions.openDetail(card.appId)}
        onOptions={() => menu.open()}
        optionsLabel={t("overlay.card.options")}
        onCancel={() => actions.onLeave()}
        onDirection={(dir) => leavesRight(dir, actions)}
        {...menu.triggerProps}
      >
        {props.children}
      </ShFocusable>
      {menu.list}
    </>
  );
}
