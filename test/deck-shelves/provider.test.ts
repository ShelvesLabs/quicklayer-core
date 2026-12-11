import { describe, expect, it, vi } from "vitest";
import type { DataProviderDescriptor, DataQuery, DeckShelvesPublicAPI } from "@deck-shelves/api";
import {
  API_RANGE,
  HABIT_FIELDS,
  habitsIntegration,
  habitsProvider,
} from "../../src/deck-shelves/provider";
import type { Engine } from "../../src/engine/engine";
import { weekOfPlay } from "./week";

const ids = HABIT_FIELDS.map((f) => f.field.id);
const query = (scope: DataQuery["scope"], entities: string[]): DataQuery => ({
  scope,
  entities,
  fields: ids,
  account: null,
  revision: 0,
});
const ask = (provider: DataProviderDescriptor, entities: string[]) =>
  provider.resolve(query("game", entities), new AbortController().signal);

function playedIds(engine: Engine): string[] {
  return engine.summary("week").games.map((g) => String(g.appId));
}

describe("the Deck Shelves provider", () => {
  it("declares its fields under its own id, for conditions and sorts", () => {
    expect(new Set(ids).size).toBe(ids.length);
    for (const { field } of HABIT_FIELDS) {
      expect(field.id.startsWith("quicklayer.")).toBe(true);
      expect(field.uses).toEqual(["filter", "sort"]);
    }
  });

  it("answers every game asked in one call, known games with numbers", async () => {
    const { engine } = await weekOfPlay();
    const played = playedIds(engine);
    const answer = await ask(habitsProvider(engine), played);
    expect(answer.complete).toBe(true);
    expect(Object.keys(answer.cells).sort()).toEqual([...played].sort());
    const first = answer.cells[played[0] ?? ""];
    expect(first?.["quicklayer.sessions30"]).toMatchObject({ known: true });
    expect(first?.["quicklayer.lastSession"]).toMatchObject({ known: true });
    await engine.dispose();
  });

  it("says unknown, never zero, for a game the history holds nothing of", async () => {
    const { engine } = await weekOfPlay();
    const answer = await ask(habitsProvider(engine), ["1"]);
    expect(Object.values(answer.cells["1"] ?? {})).toEqual(ids.map(() => ({ known: false })));
    await engine.dispose();
  });

  it("gives nothing for the device's scope", async () => {
    const { engine } = await weekOfPlay();
    const answer = await habitsProvider(engine).resolve(
      query("device", ["local"]),
      new AbortController().signal,
    );
    expect(answer).toEqual({ cells: {}, complete: true });
    await engine.dispose();
  });

  it("tells Deck Shelves to ask again when the history changes, until released", async () => {
    const { engine, time } = await weekOfPlay();
    const changed = vi.fn();
    const release = habitsProvider(engine).subscribe?.(changed);
    await engine.purge();
    expect(changed).toHaveBeenCalledWith({});
    release?.();
    const calls = changed.mock.calls.length;
    time.advance(60 * 60_000);
    await engine.purge();
    expect(changed).toHaveBeenCalledTimes(calls);
    await engine.dispose();
  });

  it("registers the provider each time Deck Shelves mounts it", async () => {
    const { engine } = await weekOfPlay();
    const registerDataProvider = vi.fn(() => () => {});
    const api = { registerDataProvider } as unknown as DeckShelvesPublicAPI;
    const integration = habitsIntegration(engine);
    integration.onMount(api);
    integration.onMount(api);
    expect(integration.apiRange).toBe(API_RANGE);
    expect(registerDataProvider).toHaveBeenCalledTimes(2);
    await engine.dispose();
  });
});
