// The cards in the mode's layout, or one quiet note. The running game's card leads the others:
// wider in the stack, a row of its own above the grid, a taller first line in the list. Without
// actions they are inert, as in a preview; with them each card is a focus stop.
import { ShOverlayCard } from "@shelveslabs/ui";
import { ShScrollingText } from "@shelveslabs/ui/scrolling-text";
import type { CSSProperties } from "react";
import { type ContextCard, explain, type RankResult, type Translate } from "../index";
import type { ArtMemory, GameArt } from "./art";
import { chainKey, useArtChain } from "./art-chain";
import { type CardActions, type CardsFocus, CardStop } from "./card-stop";
import { type PresentationKey, viewsInEnglish } from "./catalogs";
import {
  capacity,
  DEFAULT_DISPLAY,
  type DisplayOptions,
  gridShape,
  isDense,
  type Picture,
} from "./display";
import { type GameNames, gameName } from "./names";
import { TypeIcon } from "./overlay-icons";

/** A layout a preview may force; otherwise the cards follow their area (container queries). */
export type OverlayLayout = "compact" | "800p" | "1080p";

/** Why the cards are not live: capture paused, or no signals available here. */
export type Degraded = "paused" | "capture-unavailable" | null;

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

function cardClass(card: ContextCard, icons: boolean, lead: boolean): string {
  return [
    "ql-card",
    icons && "ql-card--icon",
    card.kind === "current" && "ql-card--current",
    lead && "ql-card--lead",
  ]
    .filter(Boolean)
    .join(" ");
}

interface CardProps {
  readonly card: ContextCard;
  readonly icons: boolean;
  readonly kind: ArtKind;
  readonly art?: GameArt;
  readonly memory?: ArtMemory;
  readonly t: Translate<PresentationKey>;
  readonly names?: GameNames;
  readonly lead?: boolean;
  readonly first?: boolean;
  readonly actions?: CardActions;
  readonly focus?: CardsFocus;
}

function Card(props: CardProps) {
  const { card, actions, t } = props;
  const className = cardClass(card, props.icons, props.lead === true);
  if (!actions)
    return <ShOverlayCard className={className}>{<CardBody {...props} />}</ShOverlayCard>;
  return (
    <CardStop
      card={card}
      actions={actions}
      title={gameName(card, t, props.names)}
      className={className}
      focus={props.focus}
      first={props.first === true}
      t={t}
    >
      <CardBody {...props} />
    </CardStop>
  );
}

function CardBody(props: CardProps) {
  const { card, kind, t } = props;
  const candidates = (kind && props.art?.[kind]) || NONE;
  return (
    <span className="ql-card__body">
      {props.icons ? (
        <Icon card={card} candidates={candidates} kind={kind ?? "type"} memory={props.memory} />
      ) : null}
      <span className="ql-card__text">
        <span className="sh-overlay-card__title ql-card__title">
          {card.kind === "current" ? t("overlay.card.current") : t("overlay.card.recent")}
        </span>
        <ShScrollingText className="ql-card__name">
          {gameName(card, t, props.names)}
        </ShScrollingText>
        <ShScrollingText className="ql-card__why">
          {explain(card.evidence, card.place, t)}
        </ShScrollingText>
      </span>
    </span>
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

function Quiet(props: { text: string; t: Translate<PresentationKey> }) {
  return (
    <ShOverlayCard title={props.t("overlay.quiet.title")} className="ql-card ql-quiet">
      <span className="ql-card__why">{props.text}</span>
    </ShOverlayCard>
  );
}

const isQuiet = (result: RankResult, degraded: Degraded) =>
  result.cards.length === 0 || degraded === "paused";

/** The cards the options show: a prefix of the ranking, up to the mode's capacity. */
export function shownCards(result: RankResult, display: DisplayOptions): readonly ContextCard[] {
  return result.cards.slice(0, capacity(display));
}

/** The running game's card, when it is shown, and the cards after it. */
function splitLead(cards: readonly ContextCard[]) {
  const [first, ...others] = cards;
  return first?.kind === "current" ? { lead: first, rest: others } : { lead: null, rest: cards };
}

/** The container's data attributes. The grid's rows and columns follow the number of cards under
 *  the leading one, not its size. */
function modeAttributes(display: DisplayOptions, cards: readonly ContextCard[]) {
  const { lead, rest } = splitLead(cards);
  const count = cards.length;
  const grid: Partial<ReturnType<typeof gridAttributes>> =
    display.mode === "grid" ? gridAttributes(display, rest.length) : {};
  return {
    "data-ql-lead": lead ? "on" : undefined,
    "data-ql-mode": display.mode,
    "data-ql-grid": grid.size,
    "data-ql-rows": grid.rows,
    "data-ql-text": grid.text,
    "data-ql-icons": display.icons ? "on" : "off",
    "data-ql-appearance": display.appearance,
    "data-ql-dense": isDense(display, count) ? "on" : undefined,
    style: grid.style,
  };
}

function gridAttributes(display: DisplayOptions, count: number) {
  const { rows, columns } = gridShape(count);
  return {
    size: display.gridSize,
    rows: count > 0 ? rows : undefined,
    text: display.gridText,
    style: count > 0 ? ({ "--ql-cols": columns, "--ql-rows": rows } as CSSProperties) : undefined,
  };
}

/**
 * The cards as one arrangement: a stack, a list or a grid, with a quiet line when there is nothing to show.
 */
export function OverlayCards(props: OverlayCardsProps) {
  const {
    result,
    display = DEFAULT_DISPLAY,
    art = NO_ART,
    degraded = null,
    t = viewsInEnglish,
  } = props;
  const quiet = isQuiet(result, degraded);
  const cards = quiet ? [] : shownCards(result, display);
  const kind = ART_OF[display.mode === "grid" ? display.gridPicture : display.picture];
  return (
    <div
      className="ql-slot"
      data-ql-state={quiet ? "quiet" : "cards"}
      {...modeAttributes(display, cards)}
      data-ql-layout={props.layout}
      data-ql-focus={props.actions ? "on" : undefined}
      inert={!props.actions}
    >
      <div className="ql-items">
        {quiet ? (
          <Quiet text={quietText(result, degraded, t)} t={t} />
        ) : (
          cards.map((card, i) => (
            <Card
              key={card.appId}
              card={card}
              lead={i === 0 && card.kind === "current"}
              first={i === 0}
              actions={props.actions}
              focus={props.focus}
              icons={display.icons}
              kind={kind}
              art={art[card.appId]}
              memory={props.memory}
              t={t}
              names={props.names}
            />
          ))
        )}
      </div>
    </div>
  );
}
