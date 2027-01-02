// The cards in the mode's layout, or one quiet note, on the UI library's card layer. The running
// game's card leads the others: wider in the stack, taller in the panel, a row of its own above the
// grid, a larger first line in the list. Without actions they are inert, as in a preview; with them
// each card is a focus stop, and Right or B take the focus back.
import {
  type ButtonCodesPort,
  elementSpace,
  focusElement,
  type ShColumnSpace,
  type ShDirection,
  ShSkeleton,
  useSh,
} from "@shelveslabs/ui";
import {
  ShCardArrangement,
  ShCardLayer,
  ShLayerCard,
  ShLayerFlyout,
} from "@shelveslabs/ui/card-layer";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type ContextCard,
  explain,
  type RankResult,
  systemScheduler,
  type Translate,
} from "../index";
import type { ArtMemory, GameArt } from "./art";
import { chainKey, useArtChain } from "./art-chain";
import type { CardActions } from "./card-actions";
import { menuActions, resumeAction } from "./card-menu";
import { handleTouches } from "./card-touches";
import { useSideArrival } from "./cards-side";
import { type PresentationKey, viewsInEnglish } from "./catalogs";
import {
  type CardMode,
  capacity,
  DEFAULT_DISPLAY,
  type DisplayOptions,
  isDense,
  type Picture,
} from "./display";
import {
  BannerImage,
  type ColumnAction,
  type GamePlay,
  GamePlayView,
  playFacts,
} from "./game-play";
import { hearFocusLeft } from "./focus-left";
import { leaveOutHeld } from "./held-presses";
import { createMenuFold, type QuickAccessRoom } from "./menu-fold";
import { type GameNames, gameName, nameReading } from "./names";
import { TypeIcon } from "./overlay-icons";
import { PlayCards } from "./play-cards";
import type { ReentryPort, ReentryView } from "./reentry";
import { ReentryPlay, reentryAction, reentryFacts, reentryLine, underCard } from "./reentry-view";

/** A layout a preview may force; otherwise the cards follow their area (container queries). */
export type OverlayLayout = "compact" | "800p" | "1080p";

/** Why the cards are not live: capture paused, or no signals available here. */
export type Degraded = "paused" | "capture-unavailable" | null;

/**
 * How the panel is drawn, for the edition to choose; the other layouts are the same with it.
 * @since 0.3.0
 */
export interface PanelLook {
  /** The look's own background behind the cards and a header over them; the cards alone without. */
  readonly filled?: boolean;
  /** Takes more of the space, so less is left for what opens beside it. */
  readonly wide?: boolean;
}

/** App id → its art candidates (the art state keeps image addresses only). */
export type ArtByGame = Readonly<Record<number, GameArt>>;

const NO_ART: ArtByGame = {};
const NONE: readonly string[] = [];

/** The art kind a card draws; none for the icon of its kind. */
type ArtKind = "capsule" | "icon" | "header" | null;
// A card without art draws its type's icon.
type IconKind = NonNullable<ArtKind> | "type";

const ART_OF: Readonly<Record<Picture, ArtKind>> = {
  icon: "icon",
  cover: "capsule",
  banner: "header",
  kind: null,
};

// The option that holds each layout's picture.
const PICTURE_IN = {
  stack: "picture",
  list: "listPicture",
  grid: "gridPicture",
  panel: "panelPicture",
} as const satisfies Record<CardMode, keyof DisplayOptions>;

/** What the cards draw from. */
export interface OverlayCardsProps {
  /** The ranking to draw. */
  readonly result: RankResult;
  /** The layout; `DEFAULT_DISPLAY` when left out. */
  readonly display?: DisplayOptions;
  /** The art known per game. */
  readonly art?: ArtByGame;
  /** What loaded and what did not, so a card starts from the address that worked. */
  readonly memory?: ArtMemory;
  /**
   * How the panel is drawn.
   * @since 0.3.0
   */
  readonly panel?: PanelLook;
  /** Forces a layout, for previews. */
  readonly layout?: OverlayLayout;
  /** Why the cards are not live, when they are not. */
  readonly degraded?: Degraded;
  /** Translates the views' keys; English when left out. */
  readonly t?: Translate<PresentationKey>;
  /** The client's name for a game whose sessions have none. */
  readonly names?: GameNames;
  /** What the user can do with each card; without them the cards are inert. */
  readonly actions?: CardActions;
  /**
   * The directions that go on past the cards to another plugin's, where the host stacks several on
   * one side and holds the edges of them all; none when left out.
   * @since 0.3.0
   */
  readonly exits?: readonly ShDirection[];
  /**
   * A game's play, read while a card shows it; without it a card opens the game's detail.
   * @since 0.3.0
   */
  readonly play?: (appId: number) => GamePlay;
  /** @since 0.3.0 */
  readonly quickAccess?: QuickAccessRoom;
  /** @since 0.3.0 */
  readonly onError?: (error: unknown) => void;
  /**
   * The language the dates of that play are written in; English when left out.
   * @since 0.3.0
   */
  readonly tag?: string;
  /**
   * Reentry for the running game: its card says so, and its options shrink it and open it again.
   * @since 0.3.0
   */
  readonly reentry?: ReentryView | null;
  /**
   * What those options call; none offers them.
   * @since 0.3.0
   */
  readonly reentryActions?: Pick<ReentryPort, "shrink" | "reopen">;
}

interface IconProps {
  readonly card: ContextCard;
  readonly candidates: readonly string[];
  readonly kind: IconKind;
  readonly memory?: ArtMemory;
}

/** The candidate that loads, the next one when it fails, the type icon when none is left. */
function ArtIcon(props: IconProps) {
  const chain = useArtChain(props.memory, props.card.appId, props.kind, props.candidates);
  if (chain.address === undefined) return <TypeIcon type={props.card.type} />;
  return (
    <img
      className={`ql-icon ql-icon--art ql-icon--${props.kind}`}
      src={chain.src}
      alt=""
      draggable={false}
      onLoad={chain.onLoad}
      onError={chain.onError}
    />
  );
}

function Icon(props: IconProps) {
  // A new list starts its chain again; one whose revisions alone changed keeps its picture.
  return <ArtIcon key={chainKey(props.candidates)} {...props} />;
}

function cardClass({ card, icons, reentry }: CardProps): string {
  const kinds = [
    icons && "ql-card--icon",
    card.kind === "current" && "ql-card--current",
    reentry?.open && "ql-card--reentry",
  ];
  return ["ql-card", ...kinds].filter(Boolean).join(" ");
}

interface CardProps {
  readonly card: ContextCard;
  readonly icons: boolean;
  readonly mode: CardMode;
  readonly kind: ArtKind;
  readonly art?: GameArt;
  readonly memory?: ArtMemory;
  readonly t: Translate<PresentationKey>;
  readonly names?: GameNames;
  readonly actions?: CardActions;
  /** What A does in place of opening the game's detail. */
  readonly onOpen?: (card: ContextCard) => void;
  /** On the running game's card alone. */
  readonly reentry?: ReentryView;
  readonly reentryActions?: Pick<ReentryPort, "shrink" | "reopen">;
  readonly tag: string;
}

function optionsOf({ card, reentry, reentryActions, t }: CardProps, actions: CardActions) {
  const usual = menuActions(card, actions, t);
  return reentry && reentryActions ? [reentryAction(reentry, reentryActions, t), ...usual] : usual;
}

// A on the card opens the game's detail; the options button offers the rest.
function stopOf(props: CardProps, name: string) {
  const { card, actions, t } = props;
  if (!actions) return {};
  return {
    onActivate: () => (props.onOpen ? props.onOpen(card) : actions.openDetail(card.appId)),
    menu: optionsOf(props, actions),
    menuTitle: name,
    optionsLabel: t("overlay.card.options"),
  };
}

function mediaOf(props: CardProps) {
  if (!props.icons) return undefined;
  const { card, kind } = props;
  const candidates = (kind && props.art?.[kind]) || NONE;
  return <Icon card={card} candidates={candidates} kind={kind ?? "type"} memory={props.memory} />;
}

function titleOf(props: CardProps): string | undefined {
  const { card, t } = props;
  if (props.reentry?.open) return t("overlay.card.reentry");
  if (card.kind === "current") return t("overlay.card.current");
  // In a grid block it would take the text's room.
  return props.mode === "grid" ? undefined : t("overlay.card.recent");
}

function detailOf({ card, reentry, t }: CardProps): string {
  return reentry?.open ? reentryLine(reentry, t) : explain(card.evidence, card.place, t);
}

function attachedOf({ reentry, mode, tag, t }: CardProps) {
  return reentry && underCard({ reentry, panel: mode === "panel", tag, t });
}

// While the client's name is on its way the card holds its place, and never shows the app id
// that the name would replace a moment later.
function Card(props: CardProps) {
  const { card, t } = props;
  const reading = nameReading(card, props.names);
  const name = reading ? t("overlay.card.reading-name") : gameName(card, t, props.names);
  return (
    <ShLayerCard
      className={cardClass(props)}
      title={titleOf(props)}
      name={reading ? <ShSkeleton lines={1} /> : name}
      label={reading ? name : undefined}
      detail={detailOf(props)}
      media={mediaOf(props)}
      attached={attachedOf(props)}
      cardId={String(card.appId)}
      {...stopOf(props, name)}
    />
  );
}

/** What the cards say when there are none, by why. */
export function quietText(
  result: RankResult,
  degraded: Degraded,
  t: Translate<PresentationKey> = viewsInEnglish,
): string {
  if (degraded === "paused") return t("overlay.quiet.paused");
  if (degraded === "capture-unavailable" && result.empty === "no-data")
    return t("overlay.quiet.capture-unavailable");
  if (result.empty === "no-data") return t("overlay.quiet.no-data");
  return t("overlay.quiet.thin-evidence");
}

// The note is a card that only shows; its text may take more than one line.
function Quiet(props: { text: string; t: Translate<PresentationKey> }) {
  return (
    <ShLayerCard
      className="ql-card ql-quiet"
      title={props.t("overlay.quiet.title")}
      name={props.text}
    />
  );
}

const isQuiet = (result: RankResult, degraded: Degraded) =>
  result.cards.length === 0 || degraded === "paused";

/** The cards the options show: a prefix of the ranking, up to the mode's capacity. */
export function shownCards(result: RankResult, display: DisplayOptions): readonly ContextCard[] {
  return result.cards.slice(0, capacity(display));
}

// The layer fills the element the cards are drawn in, which holds the layer's fixed box (its rule
// contains layout).
function useRootSpace() {
  const root = useRef<HTMLDivElement | null>(null);
  const [space, setSpace] = useState<ShColumnSpace | null>(null);
  const unhear = useRef<(() => void) | null>(null);
  const { ui } = useSh();
  const port = useRef(ui);
  port.current = ui;
  const setRoot = useCallback((element: HTMLDivElement | null) => {
    root.current = element;
    unhear.current?.();
    unhear.current = element && leaveOutHeld(element, () => port.current);
    setSpace(element && elementSpace(element));
  }, []);
  return { root, setRoot, space };
}

// Right leaves a card on the arrangement's right edge, toward the Quick Access menu.
const BACK = ["right"] as const;

interface ShownCards extends OverlayCardsProps {
  readonly cards: readonly ContextCard[];
  readonly quiet: boolean;
  readonly column: OpenedCard;
  readonly onOpen?: (card: ContextCard) => void;
}

interface Opened {
  readonly card: ContextCard;
  readonly mode: CardMode;
  /** Reentry as it was when the card opened it: the column keeps it once the card shrinks. */
  readonly reentry?: ReentryView;
  readonly isBeside: boolean;
}

interface OpenedCard {
  readonly opened: Opened | null;
  /** The cards' width with the menu whole, while it may be folded. */
  readonly cardsWidth?: number;
  readonly set: (opened: Omit<Opened, "isBeside"> | null) => void;
}

// Longer than the menu takes to fold or to slide back.
const SETTLED_MS = 2_000;

// A touch leaves the focus where it was, and so does the menu as it takes it to its tabs.
function findCardMovedTo(root: HTMLElement | null, from: Element | null) {
  const now = root?.ownerDocument.activeElement;
  const hasMoved = now && now !== from && root?.contains(now) && now.closest(".sh-layer-card");
  return hasMoved ? (now as HTMLElement) : null;
}

function useFocusRest(root: RefObject<HTMLElement | null>) {
  const rest = useRef<HTMLElement | null>(null);
  useEffect(() => () => rest.current?.remove(), []);
  return () => {
    if (!root.current) return;
    const { activeElement, body } = root.current.ownerDocument;
    const isElsewhere = activeElement !== body && !root.current.contains(activeElement);
    if (activeElement && isElsewhere) return;
    rest.current ??= body.appendChild(body.ownerDocument.createElement("span"));
    rest.current.tabIndex = -1;
    rest.current.style.outline = "none";
    rest.current.focus({ preventScroll: true });
  };
}

function useOpenedCard(
  mode: CardMode,
  isGone: boolean,
  root: RefObject<HTMLElement | null>,
  { quickAccess, onError }: OverlayCardsProps,
): OpenedCard {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [whole, setWhole] = useState<{ readonly width: number } | null>(null);
  if (opened && (isGone || mode !== opened.mode)) setOpened(null);
  const wanted = useRef<Omit<Opened, "isBeside"> | null>(null);
  const pressedFrom = useRef<Element | null>(null);
  const { ui } = useSh();
  const hear = useRef(onError);
  hear.current = onError;
  const close = () => {
    wanted.current = null;
    setOpened(null);
  };
  const [menu] = useState(() =>
    createMenuFold({
      isWanted: () => !findCardMovedTo(root.current, pressedFrom.current),
      onUnfold: close,
      onError: (error) => hear.current?.(error),
    }),
  );
  useLayoutEffect(
    () => () => {
      close();
      menu.unfold();
    },
    [mode, isGone],
  );
  useEffect(() => {
    if (opened || !whole) return undefined;
    const timer = systemScheduler.setTimeout(() => setWhole(null), SETTLED_MS);
    return () => systemScheduler.clearTimeout(timer);
  }, [opened, whole]);
  const set: OpenedCard["set"] = (next) => {
    wanted.current = next;
    if (!next) {
      menu.unfold();
      return setOpened(null);
    }
    if (opened || !quickAccess) return setOpened({ ...next, isBeside: opened?.isBeside ?? false });
    setWhole({ width: whole?.width ?? root.current?.clientWidth ?? 0 });
    pressedFrom.current = root.current?.ownerDocument.activeElement ?? null;
    void menu.fold(quickAccess).then((answer) => {
      if (wanted.current !== next) return;
      const movedTo = findCardMovedTo(root.current, pressedFrom.current);
      if (answer !== "ended" && !movedTo)
        return setOpened({ ...next, isBeside: answer === "folded" });
      wanted.current = null;
      if (answer !== "folded") return;
      menu.unfold();
      focusElement(ui, movedTo);
    });
  };
  const restFocus = useFocusRest(root);
  const covers = opened !== null && !opened.isBeside;
  useEffect(() => {
    if (!covers || !root.current) return undefined;
    return hearFocusLeft(root.current, () => {
      restFocus();
      set(null);
    });
  }, [covers]);
  return { opened, cardsWidth: whole?.width, set };
}

// A card that goes gives the focus back by itself; the rows of the panel's column do not.
function useLeaveWithRows(
  root: RefObject<HTMLElement | null>,
  isGone: boolean,
  actions?: CardActions,
) {
  useLayoutEffect(() => {
    const column = isGone ? root.current?.querySelector(".sh-layer-flyout") : null;
    const held = column?.ownerDocument.activeElement;
    if (held && column.contains(held) && !held.closest(".sh-layer-card")) actions?.onLeave();
  }, [isGone]);
}

// The client's focus target tells a press by the client's button codes. Without B's code no press
// would take the focus back from the cards, so they then take none, as with no actions.
function useActions(actions?: CardActions): CardActions | undefined {
  const { focus } = useSh().ui;
  if (!focus?.FocusTarget) return actions;
  const codes = (focus.buttonCodes ?? {}) as ButtonCodesPort;
  return typeof codes.CANCEL === "number" ? actions : undefined;
}

// The side hears the cards are drawn, whether they are stops or not. The client takes the focus to
// them, never the layer.
function useEntry() {
  const arrived = useSideArrival();
  return useMemo(() => {
    if (!arrived) return undefined;
    const hold = (take: (() => boolean) | null) => {
      if (take) arrived();
    };
    return { enter: () => false, hold };
  }, [arrived]);
}

const reentryOf = (card: ContextCard, { reentry }: OverlayCardsProps) =>
  card.kind === "current" && reentry?.appId === card.appId ? reentry : undefined;

// The arrangement places its children, so the cards are its children themselves.
function cardsOf(props: ShownCards) {
  const { display = DEFAULT_DISPLAY, art = NO_ART, t = viewsInEnglish } = props;
  const { mode } = display;
  const kind = ART_OF[display[PICTURE_IN[mode]]];
  return props.cards.map((card) => (
    <Card
      key={card.appId}
      card={card}
      actions={props.actions}
      onOpen={props.onOpen}
      icons={display.icons}
      mode={mode}
      kind={kind}
      art={art[card.appId]}
      memory={props.memory}
      t={t}
      names={props.names}
      reentry={reentryOf(card, props)}
      reentryActions={props.reentryActions}
      tag={props.tag ?? "en-US"}
    />
  ));
}

function panelMarks(mode: CardMode, { filled, wide }: PanelLook = {}) {
  if (mode !== "panel") return undefined;
  return [filled && "filled", wide && "wide"].filter(Boolean).join(" ") || undefined;
}

// Over the game alone a header would hardly read, so only a panel with a background has one.
function headerOf(props: ShownCards) {
  if (!props.panel?.filled) return undefined;
  const { t = viewsInEnglish } = props;
  const first = props.cards[0];
  const text =
    first?.kind === "current" && !nameReading(first, props.names)
      ? t("overlay.panel.open", { name: gameName(first, t, props.names) })
      : undefined;
  return { name: t("overlay.quiet.title"), text };
}

function Arrangement(props: ShownCards) {
  const { result, cards, display = DEFAULT_DISPLAY, degraded = null, t = viewsInEnglish } = props;
  return (
    <ShCardArrangement
      className="ql-slot"
      layout={display.mode}
      featured={cards[0]?.kind === "current"}
      dense={isDense(display, cards.length)}
      text={display.gridText}
      ground={props.panel?.filled && display.appearance === "native" ? "client" : undefined}
      header={headerOf(props)}
    >
      {props.quiet ? <Quiet text={quietText(result, degraded, t)} t={t} /> : cardsOf(props)}
    </ShCardArrangement>
  );
}

interface OpenPlayProps extends ShownCards {
  readonly open: Opened | null;
  readonly play: (appId: number) => GamePlay;
  readonly actions: CardActions;
  readonly onClose: () => void;
}

// The column has no options menu: a button there shrinks the card and opens it again. The column
// stays as it opened, with the focus on that button.
function columnActions(props: OpenPlayProps, card: ContextCard): readonly ColumnAction[] {
  const { reentry, reentryActions, t = viewsInEnglish } = props;
  const resume = resumeAction(card, props.actions, t);
  const ofReentry =
    reentryActions && reentry?.appId === card.appId
      ? reentryAction(reentry, reentryActions, t)
      : undefined;
  return [resume, ofReentry].filter((action) => action !== undefined);
}

function OpenPlay(props: OpenPlayProps & { readonly open: Opened }) {
  const {
    open,
    art = NO_ART,
    display = DEFAULT_DISPLAY,
    tag = "en-US",
    t = viewsInEnglish,
  } = props;
  const { card, reentry, isBeside } = open;
  const { appId } = card;
  const name = gameName(card, t, props.names);
  const onOpenStats = () => props.actions.openDetail(appId);
  const actions = columnActions(props, card);
  const { mode } = display;
  const text = { name, t, onOpenStats, actions };
  const layout = mode === "grid" ? "grid" : "list";
  const onBack = isBeside ? undefined : props.onClose;
  if (reentry) {
    if (mode === "panel") return <ReentryPlay {...text} reentry={reentry} tag={tag} />;
    const facts = reentryFacts({ reentry, tag, t });
    const reason = reentryLine(reentry, t);
    return <PlayCards {...text} layout={layout} onBack={onBack} reason={reason} facts={facts} />;
  }
  const play = props.play(appId);
  const reason = explain(card.evidence, card.place, t);
  const candidates = (display.icons && art[appId]?.header) || NONE;
  const banner = { appId, candidates, memory: props.memory };
  if (mode === "panel") return <GamePlayView {...text} {...banner} {...{ reason, play, tag }} />;
  const image = <BannerImage key={chainKey(candidates)} {...banner} />;
  return (
    <PlayCards
      {...text}
      layout={layout}
      onBack={onBack}
      reason={reason}
      banner={candidates.length > 0 ? image : undefined}
      facts={playFacts(layout, { play, tag, t })}
      inRows={layout === "list"}
    />
  );
}

// It stays mounted while closed, so the column can move out.
function PlayColumn({ open, ...props }: OpenPlayProps) {
  const name = open ? gameName(open.card, props.t ?? viewsInEnglish, props.names) : "";
  return (
    <ShLayerFlyout card={open && String(open.card.appId)} label={name} onClose={props.onClose}>
      {open && <OpenPlay {...props} open={open} />}
    </ShLayerFlyout>
  );
}

// The game keeps the column until the user closes it, also once its card has left the ranking.
function CardsWithPlay(props: ShownCards) {
  const { actions, play, column, display = DEFAULT_DISPLAY } = props;
  if (!actions || !play) return <Arrangement {...props} />;
  const { opened } = column;
  const openId = opened?.card.appId;
  const card = props.cards.find((shown) => shown.appId === openId);
  const open = opened && card ? { ...opened, card } : opened;
  const press = (pressed: ContextCard) => {
    const reentry = reentryOf(pressed, props);
    const next = {
      card: pressed,
      mode: display.mode,
      reentry: reentry?.open ? reentry : undefined,
    };
    column.set(pressed.appId === openId ? null : next);
  };
  return (
    <>
      <Arrangement {...props} onOpen={press} />
      <PlayColumn
        {...props}
        actions={actions}
        play={play}
        open={open}
        onClose={() => column.set(null)}
      />
    </>
  );
}

/**
 * The cards as one arrangement: a stack, a list, a grid or a panel, with a quiet line when there is
 * nothing to show.
 */
export function OverlayCards(props: OverlayCardsProps) {
  const { display = DEFAULT_DISPLAY, t = viewsInEnglish } = props;
  const actions = useActions(props.actions);
  const quiet = isQuiet(props.result, props.degraded ?? null);
  const cards = quiet ? [] : shownCards(props.result, display);
  const { root, setRoot, space } = useRootSpace();
  const isGone = quiet || !actions || !props.play;
  const column = useOpenedCard(display.mode, isGone, root, props);
  useLeaveWithRows(root, isGone, props.actions);
  const entry = useEntry();
  const hasRoom = props.quickAccess !== undefined;
  useEffect(() => (hasRoom && root.current ? handleTouches(root.current) : undefined), [hasRoom]);
  const leave = (to: CardActions) => () => {
    column.set(null);
    return to.onLeave();
  };
  return (
    <div
      ref={setRoot}
      className="ql-layer"
      data-ql-state={quiet ? "quiet" : "cards"}
      data-ql-appearance={display.appearance}
      data-ql-layout={props.layout}
      data-ql-panel={panelMarks(display.mode, props.panel)}
      inert={!actions}
    >
      {space && (
        <ShCardLayer
          space={space}
          cardsWidth={column.cardsWidth}
          label={t("overlay.quiet.title")}
          back={BACK}
          onBack={actions && leave(actions)}
          exits={display.mode === "stack" ? props.exits : undefined}
          entry={entry}
        >
          <CardsWithPlay {...props} actions={actions} cards={cards} quiet={quiet} column={column} />
        </ShCardLayer>
      )}
    </div>
  );
}
