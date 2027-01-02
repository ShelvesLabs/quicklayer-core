import type { ShSettingsPort, ShSettingsSnapshot } from "@shelveslabs/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createStore, type Engine, type I18nView, type Store, type Translate } from "../index";
import type { GameNames } from "./names";

/** Reads a store and draws again when it changes. */
export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

const NO_ARRIVALS = /* @__PURE__ */ createStore({ count: 0 });

/** The client's names, drawn again as each one being read arrives. */
export function useNames(names?: GameNames): GameNames | undefined {
  useStore(names?.arrived ?? NO_ARRIVALS);
  return names;
}

/**
 * Reads the names still missing again when the view opens, or once the game it opened over ends.
 * @since 0.3.0
 */
export function useNamesRetry(
  names: GameNames | undefined,
  { state, current }: Pick<Engine, "state" | "current">,
): void {
  const idle = useSyncExternalStore(state.subscribe, () => current() === null);
  useEffect(() => {
    if (idle) void names?.retry?.(() => current() === null);
  }, [names, idle, current]);
}

/** The translator's text; the component re-renders when the active catalog changes. */
export function useTranslator<K extends string>(i18n: I18nView<K>): Translate<K> {
  useStore(i18n.state);
  return i18n.t;
}

/** The declared settings' values, drawn again at each change. */
export function useSettingsValues(port: ShSettingsPort): ShSettingsSnapshot {
  const [values, setValues] = useState(port.get());
  useEffect(() => {
    setValues(port.get());
    return port.subscribe(setValues);
  }, [port]);
  return values;
}
