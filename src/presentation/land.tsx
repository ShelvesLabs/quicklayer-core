// The focus on the row before the place this is drawn in: where the stop that had it went away,
// or where a page now closed was opened from.
import { useSh } from "@shelveslabs/ui";
import { useEffect, useRef } from "react";
import { createStore, type Scheduler, type Store, systemScheduler } from "../index";
import { DRAW_MS, STOP, TAKE_MS, useOpenFocus } from "./open-focus";

/** The stops of the row before the element `at` is given to. */
function useRowBefore() {
  const at = useRef<HTMLSpanElement>(null);
  const stops = () => {
    const row = at.current?.previousElementSibling;
    return row ? [row, ...row.querySelectorAll(STOP)].filter((each) => each.matches(STOP)) : [];
  };
  return { at, stops };
}

// A stop's own document may still hold the focus of something hidden or gone, which says nothing of
// the client's.
const nowhere = () => [];

/** Lands on the last stop of the row before it, the button that asks first, as it is drawn. */
export function LandOnLastStop() {
  const { at, stops } = useRowBefore();
  useOpenFocus(nowhere, () => stops().reverse(), useSh().ui);
  return <span ref={at} hidden />;
}

/** Lands on the row before it as it is drawn. */
export function LandOnRow() {
  const { at, stops } = useRowBefore();
  useOpenFocus(stops, stops, useSh().ui);
  return <span ref={at} hidden />;
}

/**
 * The row of the panel to take the focus back to, set as the page that row opened is left; null
 * otherwise. The panel marks it `drawn` once that row is.
 * @since 0.3.0
 */
export type PanelReturn = Store<{ readonly row: "data" | null; readonly drawn?: boolean }>;

/**
 * The return an edition asks for as it opens the panel again. It holds while the panel draws the
 * row and for the moment the client then takes to give it the focus: later, or once the edition
 * says the panel is out of sight, the focus is the user's.
 * @since 0.3.0
 */
export interface PanelReturning {
  /** For the panel's `back`. */
  readonly state: PanelReturn;
  /** Asks for the row's focus. `follow` takes what ends the asking and answers its remover. */
  ask(follow?: (end: () => void) => () => void): void;
  /** Ends the asking. */
  end(): void;
}

/** @since 0.3.0 */
export function createPanelReturn(scheduler: Scheduler = systemScheduler): PanelReturning {
  const state: PanelReturn = createStore({ row: null });
  let stop: (() => void) | null = null;
  const end = () => {
    const ending = stop;
    stop = null;
    ending?.();
    state.set({ row: null });
  };
  return {
    state,
    ask(follow) {
      end();
      let timer = scheduler.setTimeout(end, DRAW_MS);
      const unhear = state.subscribe(() => {
        if (!state.get().drawn) return;
        scheduler.clearTimeout(timer);
        timer = scheduler.setTimeout(end, TAKE_MS);
      });
      const unfollow = follow?.(end);
      stop = () => {
        scheduler.clearTimeout(timer);
        unhear();
        unfollow?.();
      };
      state.set({ row: "data" });
    },
    end,
  };
}

/** Lands on the row before it, once for each return. */
export function LandOnReturn({ back }: { readonly back: PanelReturn }) {
  const { at, stops } = useRowBefore();
  useOpenFocus(nowhere, stops, useSh().ui);
  useEffect(() => {
    back.set({ row: "data", drawn: true });
    return () => back.set({ row: null });
  }, [back]);
  return <span ref={at} hidden />;
}
