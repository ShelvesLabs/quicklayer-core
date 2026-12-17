import { describe, expect, it, vi } from "vitest";
import type { DataProviderDescriptor, DataQuery, DeckShelvesPublicAPI } from "@deck-shelves/api";
import {
  API_RANGE,
  FIELD_NAMES_PT_BR,
  HABIT_FIELDS,
  habitsIntegration,
  habitsProvider,
  playedSource,
} from "../../src/deck-shelves/provider";
import { createEngine, type Engine } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import { SCENARIOS } from "../../src/testing/scenarios";
import { createSyntheticSource, seedHistory } from "../../src/testing/synthetic";
import { manualTime } from "../../src/testing/time";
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

  it("offers the games the history holds as a source, the last played first, up to the limit", async () => {
    const { engine } = await weekOfPlay();
    const source = playedSource(engine);
    const games = engine.summary({ from: engine.today() - 729, to: engine.today() }).games;
    const latest = [...games].sort((a, b) => b.lastPlayed - a.lastPlayed).map((g) => g.appId);
    expect(source.id).toBe("quicklayer.played");
    expect(await source.resolve(50)).toEqual(latest);
    expect(await source.resolve(1)).toEqual(latest.slice(0, 1));
    expect(await source.resolve(0)).toEqual([]);
    await engine.dispose();
  });

  it("registers the provider each time Deck Shelves mounts it", async () => {
    const { engine } = await weekOfPlay();
    const registerDataProvider = vi.fn(() => () => {});
    const registerHistoryProvider = vi.fn(() => () => {});
    const registerShelfSource = vi.fn(() => () => {});
    const registerTranslations = vi.fn();
    const api = {
      registerDataProvider,
      registerHistoryProvider,
      registerShelfSource,
      registerTranslations,
    } as unknown as DeckShelvesPublicAPI;
    const integration = habitsIntegration(engine);
    integration.onMount(api);
    integration.onMount(api);
    expect(integration.apiRange).toBe(API_RANGE);
    expect(registerDataProvider).toHaveBeenCalledTimes(2);
    expect(registerHistoryProvider).toHaveBeenCalledTimes(2);
    expect(registerShelfSource).toHaveBeenCalledTimes(2);
    expect(registerTranslations).toHaveBeenCalledWith("pt-BR", FIELD_NAMES_PT_BR);
    expect(FIELD_NAMES_PT_BR["integration_quicklayer.played"]).toBe("Jogados com o QuickLayer");
    await engine.dispose();
  });

  it("tells the battery a game drains per hour, unknown where it charged", async () => {
    const time = manualTime();
    const trip = SCENARIOS["on-the-go"];
    const engine = createEngine({
      kv: memoryKeyValue(),
      storage: "memory",
      source: createSyntheticSource(trip, time),
      clock: time.clock,
      scheduler: time.scheduler,
      beforeCapture: (history, now) => seedHistory(history, trip, now),
    });
    await engine.start();
    const games = engine.summary("month").games;
    const id = (name: string) => String(games.find((g) => g.name === name)?.appId);
    const answer = await ask(habitsProvider(engine), [id("Pixel Garden"), id("Moss Valley")]);
    expect(answer.cells[id("Pixel Garden")]?.["quicklayer.batteryPerHour"]).toEqual({
      known: true,
      value: 21.6,
    });
    expect(answer.cells[id("Moss Valley")]?.["quicklayer.batteryPerHour"]).toEqual({
      known: false,
    });
    await engine.dispose();
  });
});
