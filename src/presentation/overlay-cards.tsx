// The cards in the mode's layout, or one quiet note, on the UI library's card layer. The running
// game's card leads the others: wider in the stack, taller in the panel, a row of its own above the
// grid, a larger first line in the list. Without actions they are inert, as in a preview; with them
// each card is a focus stop, and Right or B take the focus back. In the panel a card opens the
// game's play in a column beside it.
import { elementSpace, type ShColumnSpace } from "@shelveslabs/ui";
import {
  ShCardArrangement,
  ShCardLayer,
  ShLayerCard,
  ShLayerFlyout,
} from "@shelveslabs/ui/card-layer";
import { useCallback, useState } from "react";
import { type ContextCard, explain, type RankResult, type Translate } from "../index";
import type { ArtMemory, GameArt } from "./art";
import { chainKey, useArtChain } from "./art-chain";
import type { CardActions, CardsFocus } from "./card-actions";
import { menuActions } from "./card-menu";
import { type PresentationKey, viewsInEnglish } from "./catalogs";
import {
  type CardMode,
  capacity,
  DEFAULT_DISPLAY,
  type DisplayOptions,
  isDense,
  type Picture,
} from "./display";
import { type GamePlay, GamePlayView } from "./game-play";
import { type GameNames, gameName } from "./names";
import { TypeIcon } from "./overlay-icons";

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
  /** The way in to the first card. */
  readonly focus?: CardsFocus;
  /**
   * A game's play, read while the panel shows it beside a card; without it a card of the panel
   * opens the game's detail, as in the other layouts.
   * @since 0.3.0
   */
  readonly play?: (appId: number) => GamePlay;
  /**
   * The language the dates of that play are written in; English when left out.
   * @since 0.3.0
   */
  readonly tag?: string;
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

function cardClass(card: ContextCard, icons: boolean): string {
  return ["ql-card", icons && "ql-card--icon", card.kind === "current" && "ql-card--current"]
    .filter(Boolean)
    .join(" ");
}

interface CardProps {
  readonly card: ContextCard;
  readonly icons: boolean;
  /** In a grid block a recent game's card has no heading, to leave its room to the text. */
  readonly grid: boolean;
  readonly kind: ArtKind;
  readonly art?: GameArt;
  readonly memory?: ArtMemory;
  readonly t: Translate<PresentationKey>;
  readonly names?: GameNames;
  readonly actions?: CardActions;
  /** What A does in place of opening the game's detail. */
  readonly onOpen?: (card: ContextCard) => void;
}

// A on the card opens the game's detail; the options button offers the rest.
function stopOf(props: CardProps, name: string) {
  const { card, actions, t } = props;
  if (!actions) return {};
  return {
    onActivate: () => (props.onOpen ? props.onOpen(card) : actions.openDetail(card.appId)),
    menu: menuActions(card, actions, t),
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
  if (card.kind === "current") return t("overlay.card.current");
  return props.grid ? undefined : t("overlay.card.recent");
}

function Card(props: CardProps) {
  const { card, t } = props;
  const name = gameName(card, t, props.names);
  return (
    <ShLayerCard
      className={cardClass(card, props.icons)}
      title={titleOf(props)}
      name={name}
      detail={explain(card.evidence, card.place, t)}
      media={mediaOf(props)}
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
  const [space, setSpace] = useState<ShColumnSpace | null>(null);
  const root = useCallback((element: HTMLDivElement | null) => {
    setSpace(element && elementSpace(element));
  }, []);
  return { root, space };
}

// Right leaves a card on the arrangement's right edge, toward the Quick Access menu.
const BACK = ["right"] as const;

interface ShownCards extends OverlayCardsProps {
  readonly cards: readonly ContextCard[];
  readonly quiet: boolean;
  readonly onOpen?: (card: ContextCard) => void;
}

// The arrangement places its children, so the cards are its children themselves.
function cardsOf(props: ShownCards) {
  const { display = DEFAULT_DISPLAY, art = NO_ART, t = viewsInEnglish } = props;
  const grid = display.mode === "grid";
  const kind = ART_OF[display[PICTURE_IN[display.mode]]];
  return props.cards.map((card) => (
    <Card
      key={card.appId}
      card={card}
      actions={props.actions}
      onOpen={props.onOpen}
      icons={display.icons}
      grid={grid}
      kind={kind}
      art={art[card.appId]}
      memory={props.memory}
      t={t}
      names={props.names}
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
    first?.kind === "current"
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
      header={headerOf(props)}
    >
      {props.quiet ? <Quiet text={quietText(result, degraded, t)} t={t} /> : cardsOf(props)}
    </ShCardArrangement>
  );
}

interface OpenPlayProps extends ShownCards {
  readonly open: ContextCard | null;
  readonly play: (appId: number) => GamePlay;
  readonly actions: CardActions;
  readonly onClose: () => void;
}

function OpenPlay(props: OpenPlayProps & { readonly open: ContextCard }) {
  const {
    open,
    art = NO_ART,
    display = DEFAULT_DISPLAY,
    tag = "en-US",
    t = viewsInEnglish,
  } = props;
  const { appId } = open;
  return (
    <GamePlayView
      appId={appId}
      name={gameName(open, t, props.names)}
      reason={explain(open.evidence, open.place, t)}
      candidates={(display.icons && art[appId]?.header) || NONE}
      memory={props.memory}
      play={props.play(appId)}
      tag={tag}
      t={t}
      onOpenStats={() => props.actions.openDetail(appId)}
    />
  );
}

// It stays mounted while closed, so the column can move out.
function PlayColumn({ open, ...props }: OpenPlayProps) {
  const name = open ? gameName(open, props.t ?? viewsInEnglish, props.names) : "";
  return (
    <ShLayerFlyout card={open && String(open.appId)} label={name} onClose={props.onClose}>
      {open && <OpenPlay {...props} open={open} />}
    </ShLayerFlyout>
  );
}

// The game keeps the column until the user closes it, also once its card has left the ranking.
function PanelCards(props: ShownCards) {
  const { actions, play } = props;
  const [opened, setOpened] = useState<ContextCard | null>(null);
  // The quiet note has no card to go back to.
  if (props.quiet && opened) setOpened(null);
  if (!actions || !play) return <Arrangement {...props} />;
  const open = props.cards.find((card) => card.appId === opened?.appId) ?? opened;
  return (
    <>
      <Arrangement {...props} onOpen={setOpened} />
      <PlayColumn
        {...props}
        actions={actions}
        play={play}
        open={open}
        onClose={() => setOpened(null)}
      />
    </>
  );
}

const cardsIn = (mode: CardMode) => (mode === "panel" ? PanelCards : Arrangement);

/**
 * The cards as one arrangement: a stack, a list, a grid or a panel, with a quiet line when there is
 * nothing to show.
 */
export function OverlayCards(props: OverlayCardsProps) {
  const { display = DEFAULT_DISPLAY, actions, t = viewsInEnglish } = props;
  const quiet = isQuiet(props.result, props.degraded ?? null);
  const cards = quiet ? [] : shownCards(props.result, display);
  const { root, space } = useRootSpace();
  const Cards = cardsIn(display.mode);
  return (
    <div
      ref={root}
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
          label={t("overlay.quiet.title")}
          back={BACK}
          onBack={actions && (() => actions.onLeave())}
          entry={props.focus}
        >
          <Cards {...props} cards={cards} quiet={quiet} />
        </ShCardLayer>
      )}
    </div>
  );
}
