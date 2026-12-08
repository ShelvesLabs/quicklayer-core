// The active catalog as an observable, following the locale source; the English catalog, or the
// first one given, is the final fallback.
import { createStore, type Store } from "../shared/store";
import { type Args, type Catalog, resolveLocale, type Translate, translator } from "./translate";

/** The tag of the catalog of record, when it is among the catalogs given. */
const RECORD_TAG = "en-US";

export interface I18nOptions<K extends string> {
  readonly source: LocaleSource;
  /** Every catalog the edition ships; never empty. */
  readonly catalogs: readonly Catalog<K>[];
}

export interface I18nState {
  readonly requested: string | null;
  readonly tag: string;
}

export interface I18n<K extends string = string> {
  readonly state: Store<I18nState>;
  catalog(): Catalog<K>;
  /** The text of a key in the active catalog, English when it lacks it, the key as the last resort. */
  t(key: K, args?: Args): string;
  /** Unsubscribes from the source and drops the listeners. Safe to call twice. */
  dispose(): void;
}

export type I18nView<K extends string = string> = {
  readonly state: Store<I18nState>;
  readonly t: Translate<K>;
};

function readTag(source: LocaleSource): string | null {
  try {
    const tag = source.current();
    return typeof tag === "string" ? tag : null;
  } catch {
    return null;
  }
}

function listen(source: LocaleSource, apply: (tag: string) => void): (() => void) | null {
  try {
    return source.onChange(apply);
  } catch {
    return null;
  }
}

export function createI18n<K extends string>(options: I18nOptions<K>): I18n<K> {
  const { catalogs } = options;
  const byTag = new Map(catalogs.map((c) => [c.tag, c]));
  const record = byTag.get(RECORD_TAG) ?? catalogs[0];
  const resolve = (requested: string | null) =>
    byTag.get(resolveLocale(requested, [...byTag.keys()], record.tag)) ?? record;

  let requested = readTag(options.source);
  let active = resolve(requested);
  let translate: Translate<K> = translator(active, record);
  const state = createStore<I18nState>({ requested, tag: active.tag });

  function apply(next: string): void {
    requested = typeof next === "string" ? next : null;
    const catalog = resolve(requested);
    if (catalog === active) return;
    active = catalog;
    translate = translator(active, record);
    state.set({ requested, tag: active.tag });
  }

  let off = listen(options.source, apply);

  return {
    state,
    catalog: () => active,
    t: (key, args) => translate(key, args),
    dispose() {
      off?.();
      off = null;
      state.clear();
    },
  };
}

/** The current language and its changes, or a fixed tag. */
export interface LocaleSource {
  current(): string;
  /** Calls the listener with the new tag on every change; returns the unsubscribe. */
  onChange(listener: (tag: string) => void): () => void;
}
