// The focus as the page opens and as its levels open and close, each one drawing the whole page
// again: into the body of what opened, and back to the stop it was opened from.
import { focusElement, type HostUiPort } from "@shelveslabs/ui";
import { type RefObject, useEffect, useRef } from "react";
import { STOP, useOpenFocus } from "./open-focus";

const BODY = { selector: `.sh-page__body ${STOP}`, place: 0 };

/** Every stop but the notices, which come and go with the level they were made on. */
const COUNTED = `${STOP}:not(:is(.ql-change,.ql-import-said) *)`;

const isHeaderControl = (stop: Element) => stop.closest(".sh-section__control") !== null;

/** A section's own control last: the focus opens on what the section holds, when it holds any. */
const controlsLast = (stops: readonly Element[]) => [
  ...stops.filter((stop) => !isHeaderControl(stop)),
  ...stops.filter(isHeaderControl),
];

/** The stops from `place` on, then the ones before it going back. A page that got shorter than
 *  the place starts from its last stop, so the focus always has where to land. */
function nearestFirst<T>(stops: readonly T[], place: number): T[] {
  const from = Math.max(0, Math.min(place, stops.length - 1));
  return [...stops.slice(from), ...stops.slice(0, from).reverse()];
}

/** Moves the focus among the stops of the element that holds `inside`. */
export function useLevelFocus(inside: RefObject<Element | null>, ui: HostUiPort = {}) {
  const left = useRef<number[]>([]);
  const next = useRef<typeof BODY | null>(null);
  const stops = (selector: string): Element[] =>
    controlsLast([...(inside.current?.parentElement?.querySelectorAll(selector) ?? [])]);

  /** Keeps the place of the stop with the focus, to come back to. */
  const mark = () => {
    const active = inside.current?.ownerDocument.activeElement ?? null;
    left.current.push(active ? stops(COUNTED).indexOf(active) : -1);
  };

  useOpenFocus(
    () => stops(STOP),
    () => stops(BODY.selector),
    ui,
  );

  useEffect(() => {
    if (!next.current) return;
    const { selector, place } = next.current;
    next.current = null;
    // A group takes no focus of its own without a client that enters it.
    nearestFirst(stops(selector), place).find((stop) => focusElement(ui, stop));
  });

  return {
    /** Before a level opens. */
    enter() {
      mark();
      next.current = BODY;
    },
    /** Before something covers the page as it is. */
    cover: mark,
    /** To the first stop of `selector`, once it is drawn. */
    goTo(selector: string) {
      next.current = { selector, place: 0 };
    },
    /** Before a level closes. */
    leave() {
      next.current = { selector: COUNTED, place: Math.max(0, left.current.pop() ?? 0) };
    },
    /** Before the stop with the focus goes away. */
    land() {
      left.current = [];
      next.current = BODY;
    },
    /** When the levels close at once, by a tab or an arrow that keeps the focus. */
    forget() {
      left.current = [];
    },
  };
}
