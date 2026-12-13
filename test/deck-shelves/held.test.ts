// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LeaseState } from "../../src/capture/lease";
import { registerWhileHeld } from "../../src/deck-shelves/index";
import type { Engine } from "../../src/engine/engine";
import { createStore } from "../../src/shared/store";

const QUEUE = Symbol.for("deck-shelves/pending");

interface Entry {
  integration: { name: string; onMount(api: unknown): void };
  unsub?: () => void;
  canceled?: boolean;
}

const scope = globalThis as unknown as Record<string | symbol, unknown>;
function queue(): Entry[] {
  scope[QUEUE] ??= [];
  return scope[QUEUE] as Entry[];
}

// Deck Shelves as the habits see it: it drains the shared queue when it starts, mounts each entry
// with an API that registers data and history providers, and ends the mounts when it stops.
function deckShelves() {
  const providers = new Set<string>();
  const histories = new Set<string>();
  const mount = (entry: Entry) => {
    const releases: (() => void)[] = [];
    const held = (into: Set<string>) => (provider: { id: string }) => {
      into.add(provider.id);
      releases.push(() => into.delete(provider.id));
    };
    entry.integration.onMount({
      registerDataProvider: held(providers),
      registerHistoryProvider: held(histories),
      registerShelfSource: () => () => {},
      registerTranslations: () => {},
    });
    return () => {
      for (const release of releases) release();
    };
  };
  const register = (integration: Entry["integration"]) => {
    const entry: Entry = { integration };
    entry.unsub = mount(entry);
    queue().push(entry);
    return () => {
      queue().splice(queue().indexOf(entry), 1);
      entry.unsub?.();
    };
  };
  return {
    providers,
    histories,
    start() {
      scope.deckShelves = { version: 5, contractVersion: "5.0.0", api: {}, register };
      for (const entry of queue().filter((e) => !e.canceled && !e.unsub))
        entry.unsub = mount(entry);
      globalThis.dispatchEvent(new Event("deck-shelves:ready"));
    },
    stop() {
      for (const entry of queue()) entry.unsub?.();
      for (const entry of queue()) delete entry.unsub;
      delete scope.deckShelves;
    },
  };
}

const engine = {
  state: { get: () => ({ revision: 0 }), subscribe: () => () => {} },
  summary: () => ({}),
  today: () => 0,
} as unknown as Engine;

const HELD: LeaseState = { held: true };
const OTHER: LeaseState = { held: false, holder: "quicklayer-other" };

function lease(state: LeaseState | null = null) {
  return createStore<{ readonly state: LeaseState | null }>({ state });
}

afterEach(() => {
  delete scope.deckShelves;
  delete scope[QUEUE];
});

describe("the habits offered while held", () => {
  it("are offered only while this copy holds the capture", () => {
    const ds = deckShelves();
    ds.start();
    const held = lease();
    const stop = registerWhileHeld(engine, held, vi.fn());
    expect(ds.providers.size).toBe(0);
    held.set({ state: HELD });
    expect([...ds.providers]).toEqual(["quicklayer"]);
    held.set({ state: OTHER });
    expect(ds.providers.size).toBe(0);
    held.set({ state: HELD });
    held.set({ state: HELD });
    expect([...ds.providers]).toEqual(["quicklayer"]);
    expect(queue()).toHaveLength(1);
    stop();
    expect(ds.providers.size).toBe(0);
    expect(queue()).toHaveLength(0);
  });

  it("reach a Deck Shelves that loads later, and come back after it is updated", () => {
    const stop = registerWhileHeld(engine, lease(HELD), vi.fn());
    const ds = deckShelves();
    ds.start();
    expect([...ds.providers]).toEqual(["quicklayer"]);
    ds.stop();
    expect(ds.providers.size).toBe(0);
    const updated = deckShelves();
    updated.start();
    expect([...updated.providers]).toEqual(["quicklayer"]);
    expect([...updated.histories]).toEqual(["quicklayer"]);
    stop();
    expect(updated.providers.size).toBe(0);
    expect(updated.histories.size).toBe(0);
  });

  it("are reported and stay off when registering fails", () => {
    scope.deckShelves = {
      register: () => {
        throw new Error("duplicate");
      },
    };
    const warn = vi.fn();
    const stop = registerWhileHeld(engine, lease(HELD), warn);
    expect(warn).toHaveBeenCalledWith(expect.any(Error));
    stop();
  });
});
