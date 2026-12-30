// Ranks when the cards are drawn and on every change; asks for the art of the shown games once
// per drawing.
import { type HostUiPort, ShProvider } from "@shelveslabs/ui";
import { Component, useEffect, useState } from "react";
import { createStore, type Engine, type I18nView, type Store } from "../index";
import type { Art, ArtMemory } from "./art";
import type { CardActions, CardsFocus } from "./card-actions";
import type { PresentationKey } from "./catalogs";
import type { Display } from "./display";
import { type GamePlayEngine, gamePlay } from "./game-play";
import { useStore, useTranslator } from "./hooks";
import type { GameNames } from "./names";
import { type Degraded, OverlayCards, type PanelLook, shownCards } from "./overlay-cards";
import { OVERLAY_CSS } from "./overlay-styles";
import { QUICKLAYER_ID } from "./theme";

/** What the arrangement needs from the engine: its read model, the cached ranking and, for the
 *  panel, a game's play. */
export type OverlayEngine = Pick<Engine, "state" | "rankNow"> & GamePlayEngine;
/** What the arrangement needs from the display: its state. */
export type OverlayDisplay = Pick<Display, "state">;
/** What it needs from the art: the known art, the call that reads more and the end of a drawing. */
export type OverlayArt = Pick<Art, "state" | "request" | "drawingEnded" | keyof ArtMemory>;

/** What `OverlayCardRoot` needs. */
export interface OverlayCardRootProps {
  /** The ranking and the engine's state. */
  readonly engine: OverlayEngine;
  /** The display options. */
  readonly display: OverlayDisplay;
  /** The art reader. */
  readonly art: OverlayArt;
  /** The active catalog's text; the arrangement re-renders when the language changes. */
  readonly i18n: I18nView<PresentationKey>;
  /** The root's plugin id; the layer's rules and a theme's selectors expect `QUICKLAYER_ID`, the
   *  default. */
  readonly pluginId?: string;
  /** The UI library's stylesheet text, as the edition loads it. */
  readonly css?: string;
  /** The client's name for a game whose sessions have none. */
  readonly names?: GameNames;
  /** Called with what a drawing of the cards threw; they are drawn anew once. */
  readonly onError?: (error: unknown) => void;
  /** The panel's reload, shared with `ReloadCards`: each one draws the cards anew. */
  readonly reload?: CardsReload;
  /** What the user can do with each card; without them the cards cannot take the focus. */
  readonly actions?: CardActions;
  /** The way in the edition calls to move the focus to the cards. */
  readonly focus?: CardsFocus;
  /**
   * How the panel is drawn.
   * @since 0.3.0
   */
  readonly panel?: PanelLook;
  /** The client's focus and menus, as the edition lends them. Its focus target goes with its
   *  button codes (`focus.buttonCodes`): without B's code the cards take no focus. */
  readonly ui?: HostUiPort;
}

/** Draws the cards anew from the panel, also after a drawing that failed twice. */
export interface CardsReload {
  /** How many reloads were asked. */
  readonly state: Store<{ readonly count: number }>;
  reload(): void;
}

/** The reload an edition shares between its cards and its panel. */
export function createCardsReload(): CardsReload {
  const state = createStore({ count: 0 });
  return { state, reload: () => state.set({ count: state.get().count + 1 }) };
}

const NO_RELOADS = /* @__PURE__ */ createCardsReload();

interface CardsTries {
  readonly broken: boolean;
  readonly tries: number;
  /** The reload these tries count from. */
  readonly reloads: number;
}

// A drawing that throws would leave the edition's root empty for good: the cards are mounted
// again once, and a second failure leaves them out until the next showing or a reload.
class CardsBoundary extends Component<
  { cards: OverlayCardRootProps; reloads: number },
  CardsTries
> {
  state: CardsTries = { broken: false, tries: 0, reloads: this.props.reloads };

  static getDerivedStateFromProps(
    props: { reloads: number },
    state: CardsTries,
  ): Partial<CardsTries> | null {
    return props.reloads === state.reloads
      ? null
      : { broken: false, tries: 0, reloads: props.reloads };
  }

  static getDerivedStateFromError(): Partial<CardsTries> {
    return { broken: true };
  }

  componentDidCatch(error: unknown): void {
    this.props.cards.onError?.(error);
    this.setState((state) => ({ broken: false, tries: state.tries + 1 }));
  }

  render() {
    const { broken, tries, reloads } = this.state;
    if (broken || tries > 1) return null;
    return <LiveCards key={`${reloads}.${tries}`} {...this.props.cards} />;
  }
}

function degradedOf(state: ReturnType<OverlayEngine["state"]["get"]>): Degraded {
  if (state.paused) return "paused";
  return state.capture === "unavailable" ? "capture-unavailable" : null;
}

function useOverlayResult(engine: OverlayEngine) {
  // Re-renders on every engine change; rankNow() caches per change and per minute.
  const state = useStore(engine.state);
  const result = engine.rankNow();
  return { result: state.paused ? { ...result, cards: [] } : result, degraded: degradedOf(state) };
}

/** How long a reload leaves the cards out before drawing them again. */
const RELOAD_GAP_MS = 300;

// A drawing anew looks the same as the one before, so the cards leave for a moment and come
// back: the user sees the reload happened.
function useReloadGap(count: number): boolean {
  const [drawn, setDrawn] = useState(count);
  useEffect(() => {
    if (drawn === count) return;
    const timer = setTimeout(() => setDrawn(count), RELOAD_GAP_MS);
    return () => clearTimeout(timer);
  }, [count, drawn]);
  return drawn === count;
}

/**
 * The cards wired to the engine, the display options and the art: draws again as any of them changes.
 */
export function OverlayCardRoot(props: OverlayCardRootProps) {
  const { count } = useStore((props.reload ?? NO_RELOADS).state);
  const shown = useReloadGap(count);
  return shown ? <CardsBoundary cards={props} reloads={count} /> : null;
}

function LiveCards(props: OverlayCardRootProps) {
  const { art } = props;
  const { result, degraded } = useOverlayResult(props.engine);
  const display = useStore(props.display.state).options;
  const known = useStore(art.state).art;
  const t = useTranslator(props.i18n);
  const { tag } = useStore(props.i18n.state);
  const wanted = display.icons ? shownCards(result, display).map((card) => card.appId) : [];
  const key = JSON.stringify(wanted);
  useEffect(() => {
    const ids = JSON.parse(key) as number[];
    if (ids.length > 0) art.request(ids);
  }, [art, key]);
  // The edition unmounts the cards when it hides them: the next drawing reads the art again.
  useEffect(() => () => art.drawingEnded(), [art]);
  // The provider keeps the library's stylesheet as one element per text in the document, shared
  // with the panel; the arrangement's own rules travel in a style element of their own, so the
  // library's rules are not inserted a second time with them.
  return (
    <ShProvider
      pluginId={props.pluginId ?? QUICKLAYER_ID}
      ui={props.ui}
      css={props.css}
      className="ql-root"
    >
      <style>{OVERLAY_CSS}</style>
      <OverlayCards
        result={result}
        display={display}
        art={known}
        memory={art}
        degraded={degraded}
        t={t}
        names={props.names}
        panel={props.panel}
        actions={props.actions}
        focus={props.focus}
        play={(appId) => gamePlay(props.engine, appId)}
        tag={tag}
      />
    </ShProvider>
  );
}
