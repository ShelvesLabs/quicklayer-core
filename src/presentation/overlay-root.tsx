// Ranks when the cards are drawn and on every change; asks for the art of the shown games once
// per drawing.
import { ShProvider } from "@shelveslabs/ui";
import { useEffect } from "react";
import type { Engine, I18nView } from "../index";
import type { Art } from "./art";
import type { PresentationKey } from "./catalogs";
import type { Display } from "./display";
import { useStore, useTranslator } from "./hooks";
import type { GameNames } from "./names";
import { type Degraded, OverlayCards, shownCards } from "./overlay-cards";
import { OVERLAY_CSS } from "./overlay-styles";

/** What the arrangement needs from the engine: its read model and the cached ranking. */
export type OverlayEngine = Pick<Engine, "state" | "rankNow">;
/** What the arrangement needs from the display: its state. */
export type OverlayDisplay = Pick<Display, "state">;
/** What it needs from the art: the known art, the call that reads more and the end of a drawing. */
export type OverlayArt = Pick<Art, "state" | "request" | "drawingEnded">;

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
  /** Scopes the stylesheet to the edition's plugin. */
  readonly pluginId: string;
  /** The UI library's stylesheet text, as the edition loads it. */
  readonly css?: string;
  /** The client's name for a game whose sessions have none. */
  readonly names?: GameNames;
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

/**
 * The cards wired to the engine, the display options and the art: draws again as any of them changes.
 */
export function OverlayCardRoot(props: OverlayCardRootProps) {
  const { art } = props;
  const { result, degraded } = useOverlayResult(props.engine);
  const display = useStore(props.display.state).options;
  const known = useStore(art.state).art;
  const t = useTranslator(props.i18n);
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
    <ShProvider pluginId={props.pluginId} css={props.css} className="ql-root">
      <style>{OVERLAY_CSS}</style>
      <OverlayCards
        result={result}
        display={display}
        art={known}
        degraded={degraded}
        t={t}
        names={props.names}
      />
    </ShProvider>
  );
}
