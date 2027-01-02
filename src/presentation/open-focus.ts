// The focus as something of ours opens: on its first stop. A client that is still drawing its own
// screen takes no focus yet, so it is asked again until it does or the user moves.
import { focusElement, type HostUiPort } from "@shelveslabs/ui";
import { type RefObject, useEffect, useRef } from "react";
import { systemScheduler } from "../index";

/** What the client's navigation, a keyboard or a pointer can land on. */
export const STOP = ":is([data-sh-target],[tabindex],button,input)";

/** How often the client is asked again, and how many times at most. */
const ASK_AGAIN_MS = 100;
const ASKS = 30;
/** How long a client may take to draw what opens. */
export const DRAW_MS = ASKS * ASK_AGAIN_MS;
/** How long it may then take to give a row drawn the focus. */
export const TAKE_MS = 1_500;

interface Opening {
  /** Every stop of what opened: the user may have moved to any of them meanwhile. */
  readonly inside: () => readonly Element[];
  /** The stops the focus may open on, the first that takes it. */
  readonly stops: () => readonly Element[];
  readonly ui: HostUiPort;
  /** The stop the document's focus was last put on. */
  asked: Element | null;
}

/** Whether the client's navigation took the stop; true where there is nothing to ask. */
function clientTook(ui: HostUiPort, stop: Element | undefined): boolean {
  const moveTo = ui.focus?.moveTo;
  if (!moveTo || !stop) return true;
  try {
    return moveTo(stop);
  } catch {
    return false;
  }
}

/** Whether the focus is already on another stop than the one asked for. */
function hasMoved(opening: Opening): boolean {
  const active = opening.stops()[0]?.ownerDocument.activeElement ?? null;
  return active !== null && active !== opening.asked && opening.inside().includes(active);
}

/** Asks once; true when there is nothing more to ask. */
function ask(opening: Opening): boolean {
  if (hasMoved(opening)) return true;
  const stops = opening.stops();
  const client = Boolean(opening.ui.focus?.moveTo);
  if (client && clientTook(opening.ui, stops[0])) return true;
  // Until the client takes it, the document's focus lets a keyboard reach what opened.
  opening.asked = stops.find((stop) => focusElement({}, stop)) ?? null;
  return !client;
}

/**
 * Puts the focus on the first of `stops()` that takes it, once what holds them is drawn. Only the
 * first draw asks, and never takes the focus back from another stop of `inside()`.
 */
export function useOpenFocus(
  inside: () => readonly Element[],
  stops: () => readonly Element[],
  ui: HostUiPort = {},
) {
  const opening = useRef<Opening>({ inside, stops, ui, asked: null });
  useEffect(() => {
    let left = ASKS;
    let timer: unknown = null;
    const again = () => {
      if (ask(opening.current) || left === 0) return;
      left -= 1;
      timer = systemScheduler.setTimeout(again, ASK_AGAIN_MS);
    };
    again();
    return () => systemScheduler.clearTimeout(timer);
  }, []);
}

/** The same for an element's own stops, as a dialog drawn in place has them. */
export function useOpenFocusIn(root: RefObject<Element | null>, ui?: HostUiPort) {
  const stops = () => [...(root.current?.querySelectorAll(STOP) ?? [])];
  useOpenFocus(stops, stops, ui);
}
