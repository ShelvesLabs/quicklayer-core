// The cards in the mode's layout, or one quiet note. Presentation only: no timers, input or
// focus.
import { ShOverlayCard } from "@shelveslabs/ui";
import { useState, type CSSProperties } from "react";
import {
  type CardType,
  type ContextCard,
  explain,
  type RankResult,
  type Translate,
} from "../index";
import type { GameArt } from "./art";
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
  /** Forces a layout, for previews. */
  readonly layout?: OverlayLayout;
  /** Why the cards are not live, when they are not. */
  readonly degraded?: Degraded;
  /** Translates the views' keys; English when left out. */
  readonly t?: Translate<PresentationKey>;
  /** The client's name for a game whose sessions have none. */
  readonly names?: GameNames;
}

/** The first candidate that loads, the next one when it fails, the type icon when none is left. */
function ArtIcon(props: { candidates: readonly string[]; kind: IconKind; type: CardType }) {
  const [index, setIndex] = useState(0);
  const src = props.candidates[index];
  if (src === undefined) return <TypeIcon type={props.type} />;
  return (
    <img
      className={`ql-icon ql-icon--art ql-icon--${props.kind}`}
      src={src}
      alt=""
      draggable={false}
      onError={() => setIndex(index + 1)}
    />
  );
}

function Icon(props: { card: ContextCard; candidates: readonly string[]; kind: IconKind }) {
  // A new list (the next drawing's read) starts again at its first candidate.
  return (
    <ArtIcon
      key={props.candidates.join("\n")}
      candidates={props.candidates}
      kind={props.kind}
      type={props.card.type}
    />
  );
}

function cardClass(card: ContextCard, icons: boolean): string {
  return ["ql-card", icons && "ql-card--icon", card.kind === "current" && "ql-card--current"]
    .filter(Boolean)
    .join(" ");
}

interface CardProps {
  readonly card: ContextCard;
  readonly icons: boolean;
  readonly kind: ArtKind;
  readonly art?: GameArt;
  readonly t: Translate<PresentationKey>;
  readonly names?: GameNames;
}

function Card(props: CardProps) {
  const { card, kind, t } = props;
  const candidates = (kind && props.art?.[kind]) || NONE;
  return (
    <ShOverlayCard className={cardClass(card, props.icons)}>
      <span className="ql-card__body">
        {props.icons ? <Icon card={card} candidates={candidates} kind={kind ?? "type"} /> : null}
        <span className="ql-card__text">
          <span className="sh-overlay-card__title ql-card__title">
            {card.kind === "current" ? t("overlay.card.current") : t("overlay.card.recent")}
          </span>
          <span className="ql-card__name">{gameName(card, t, props.names)}</span>
          <span className="ql-card__why">{explain(card.evidence, card.place, t)}</span>
        </span>
      </span>
    </ShOverlayCard>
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

/** The container's data attributes. The grid's columns follow the number of cards, not its size. */
function modeAttributes(display: DisplayOptions, count: number) {
  const grid: Partial<ReturnType<typeof gridAttributes>> =
    display.mode === "grid" ? gridAttributes(display, count) : {};
  return {
    "data-ql-mode": display.mode,
    "data-ql-grid": grid.size,
    "data-ql-text": grid.text,
    "data-ql-icons": display.icons ? "on" : "off",
    "data-ql-appearance": display.appearance,
    "data-ql-dense": isDense(display, count) ? "on" : undefined,
    style: grid.style,
  };
}

function gridAttributes(display: DisplayOptions, count: number) {
  return {
    size: display.gridSize,
    text: display.gridText,
    style: count > 0 ? ({ "--ql-cols": gridShape(count).columns } as CSSProperties) : undefined,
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
      {...modeAttributes(display, cards.length)}
      data-ql-layout={props.layout}
      inert
    >
      <div className="ql-items">
        {quiet ? (
          <Quiet text={quietText(result, degraded, t)} t={t} />
        ) : (
          cards.map((card) => (
            <Card
              key={card.appId}
              card={card}
              icons={display.icons}
              kind={kind}
              art={art[card.appId]}
              t={t}
              names={props.names}
            />
          ))
        )}
      </div>
    </div>
  );
}
