import type { LocaleSource } from "./i18n/i18n";
import type { KeyValue } from "./history/storage";
import type { Clock, Scheduler } from "./engine/engine";

/** A locale source that never changes: platforms that do not tell the language, previews, tests. */

export function fixedLocale(tag = "en-US"): LocaleSource {
  return { current: () => tag, onChange: () => () => undefined };
}

/** The history's key-value port in memory: tests, and platforms without storage. */

export interface MemoryKeyValue extends KeyValue {
  /** Every stored key with its value, as a copy. */
  dump(): Record<string, unknown>;
  /** The stored size, counted as the length of each key and its JSON text. */
  size(): number;
}

/**
 * A key-value store that lives until the edition restarts; values are kept as JSON text, so what comes back is a copy.
 * @param initial Keys to start with.
 * @example
 * const kv = memoryKeyValue();
 * await kv.set("prefs", { paused: false });
 * await kv.get("prefs"); // { paused: false }
 */
export function memoryKeyValue(initial: Record<string, unknown> = {}): MemoryKeyValue {
  const data = new Map<string, string>(
    Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]),
  );
  return {
    get: async (key) => {
      const text = data.get(key);
      return text === undefined ? undefined : JSON.parse(text);
    },
    set: async (key, value) => void data.set(key, JSON.stringify(value)),
    remove: async (key) => void data.delete(key),
    dump: () => Object.fromEntries([...data].map(([k, v]) => [k, JSON.parse(v)])),
    size: () => [...data].reduce((n, [k, v]) => n + k.length + v.length, 0),
  };
}

/** The system clocks: the wall clock, the monotonic clock and the user's time zone offset. */

export const systemClock: Clock = {
  now: () => Date.now(),
  mono: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  tzOffsetMin: (at) => new Date(at).getTimezoneOffset(),
  timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
};

/** The system timer, behind the engine's scheduler port. */

export const systemScheduler: Scheduler = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};
