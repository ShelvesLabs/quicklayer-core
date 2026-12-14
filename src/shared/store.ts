/** A small observable value; a patch replaces keys, never mutates. */
export interface Store<T> {
  /** The current value. */
  get(): T;
  /** Merges `patch` into the value and tells every listener. */
  set(patch: Partial<T>): void;
  /** Calls `listener` after each change; returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** Drops every listener. */
  clear(): void;
  /** How many listeners are subscribed. */
  listeners(): number;
}

/**
 * A store holding `initial`.
 * @example
 * const store = createStore({ count: 0 });
 * const off = store.subscribe(() => console.log(store.get().count));
 * store.set({ count: 1 });
 * off();
 */
export function createStore<T extends object>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(patch) {
      value = { ...value, ...patch };
      for (const listener of Array.from(listeners)) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    clear: () => listeners.clear(),
    listeners: () => listeners.size,
  };
}
