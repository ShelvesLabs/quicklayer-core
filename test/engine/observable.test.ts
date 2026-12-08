import { describe, expect, it, vi } from "vitest";
import { createStore } from "../../src/shared/store";

describe("store", () => {
  it("merges patches, notifies listeners and drops them on clear", () => {
    const store = createStore({ a: 1, b: "x" });
    const listener = vi.fn();
    const off = store.subscribe(listener);
    store.set({ a: 2 });
    expect(store.get()).toEqual({ a: 2, b: "x" });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    store.set({ b: "y" });
    expect(listener).toHaveBeenCalledTimes(1);
    store.subscribe(() => undefined);
    store.subscribe(() => undefined);
    expect(store.listeners()).toBe(2);
    store.clear();
    expect(store.listeners()).toBe(0);
  });
});
