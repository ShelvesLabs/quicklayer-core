// A history as a build that knows only the six keys finds it: the keys written beside them are
// not there for it, and it never writes or removes one.
import type { KeyValue } from "../../src/history/storage";

const BESIDE: ReadonlySet<string> = new Set(["revisions", "earlier", "notes"]);

export function asEarlierBuild(inner: KeyValue): KeyValue {
  return {
    get: async (key) => (BESIDE.has(key) ? undefined : inner.get(key)),
    set: async (key, value) => {
      if (BESIDE.has(key)) throw new Error(`an earlier build wrote ${key}`);
      await inner.set(key, value);
    },
    remove: async (key) => {
      if (!BESIDE.has(key)) await inner.remove(key);
    },
  };
}
