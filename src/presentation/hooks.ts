import type { ShSettingsPort, ShSettingsSnapshot } from "@shelveslabs/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { I18nView, Store, Translate } from "../index";

/** Reads a store and draws again when it changes. */
export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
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
