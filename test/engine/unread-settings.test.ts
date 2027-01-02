import { describe, expect, it, vi } from "vitest";

import {
  type CaptureSink,
  createEngine,
  type Engine,
  type EngineOptions,
} from "../../src/engine/engine";
import type { RestorePoint } from "../../src/engine/points";
import type { EngineSettings } from "../../src/engine/settings";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue, type MemoryKeyValue } from "../../src/platform";
import type { CaptureSignal } from "../../src/sessions/events";
import { HOUR, MINUTE } from "../../src/shared/time";
import { manualTime, T0 } from "../../src/testing/time";
import { flush } from "../helpers";

const DEFAULTS = { minSessionMinutes: 5, mergeGapMinutes: 2 };

async function engineOver(
  kv: MemoryKeyValue,
  given: Partial<EngineOptions> = {},
  time = manualTime(),
  whileOpening: (engine: Engine) => void = () => {},
) {
  let sink: CaptureSink = () => undefined;
  const engine = createEngine({
    kv,
    storage: "memory",
    clock: time.clock,
    scheduler: time.scheduler,
    source: {
      id: "hand",
      start(to) {
        sink = to;
        return { stop: () => undefined };
      },
    },
    ...given,
  });
  const starting = engine.start();
  whileOpening(engine);
  await starting;
  const play = async (appId: number, minutes: number) => {
    sink({ kind: "app.start", appId });
    await flush();
    time.advance(minutes * MINUTE);
    sink({ kind: "app.stop", appId });
    await flush();
    time.advance(10 * HOUR);
  };
  return { engine, play, tell: (signal: CaptureSignal) => sink(signal) };
}

describe("the history while the settings are not read", () => {
  const playedWith = async (settings: Partial<EngineSettings>) => {
    const kv = memoryKeyValue();
    const { engine, play } = await engineOver(kv, { settings });
    for (const appId of [1, 2, 3]) await play(appId, 2);
    engine.updateSettings({ minSessionMinutes: 1, mergeGapMinutes: 2, keepEvents: false });
    await flush();
    const shown = engine.historyView()?.view.sessions.map((s) => s.appId) ?? [];
    return { shown, stored: (await kv.get("sessions")) as readonly unknown[] };
  };

  it("loses no short session to the default minimum, and settles them once read", async () => {
    const { shown, stored } = await playedWith({ ...DEFAULTS, keepEvents: true });
    expect(shown).toEqual([1, 2, 3]);
    expect(stored).toHaveLength(3);
    expect((await playedWith(DEFAULTS)).shown).toEqual([3]);
  });
});

it("settles the history whose settings are read while it opens", async () => {
  const kv = memoryKeyValue();
  const settings = { ...DEFAULTS, keepEvents: true };
  const openStore = HistoryStore.open.bind(HistoryStore);
  const open = vi.spyOn(HistoryStore, "open");
  const { play } = await engineOver(kv, { settings }, manualTime(), (engine) => {
    open.mockImplementationOnce((...given) => {
      const opening = openStore(...given);
      engine.updateSettings({ keepEvents: false });
      return opening;
    });
  });
  expect(open).toHaveBeenCalledOnce();
  for (const appId of [1, 2, 3]) await play(appId, 30);
  expect(await kv.get("sessions")).toHaveLength(2);
});

describe("the log as the settings are read", () => {
  const GAMES = 1_100;

  async function longLog(): Promise<MemoryKeyValue> {
    const kv = memoryKeyValue();
    const store = await HistoryStore.open(kv, { policy: { keepEvents: true } });
    await store.startRun();
    for (let at = 0; at < GAMES; at++) {
      const [start, end] = [at * 30 * MINUTE, (at * 30 + 20) * MINUTE];
      await store.append({ kind: "app.start", appId: 1 + (at % 9) }, T0 + start, start, true);
      await store.append({ kind: "app.stop", appId: 1 + (at % 9) }, T0 + end, end, true);
    }
    await store.save();
    return kv;
  }

  it("is compacted before a signal on its way finds it over its room", async () => {
    const settings = { ...DEFAULTS, retentionDays: 365, keepEvents: true };
    const time = manualTime(T0 + GAMES * 30 * MINUTE);
    const { engine, tell } = await engineOver(await longLog(), { settings }, time);
    tell({ kind: "app.start", appId: 1 });
    engine.updateSettings({ keepEvents: false });
    tell({ kind: "app.stop", appId: 1 });
    engine.updateSettings({ showCurrentSession: false });
    await flush();
    expect(engine.historyView()?.view.sessions).toHaveLength(GAMES);
  });
});

describe("the settings a restore point holds", () => {
  it("come from the newest one that has them, and change nothing", async () => {
    let held: Readonly<Record<string, unknown>> | undefined = { retentionDays: 90 };
    const settings = { get: () => held, set: () => expect.unreachable("nothing is written") };
    const kv = memoryKeyValue();
    const { engine, play } = await engineOver(kv, {
      data: { restorePoints: memoryKeyValue(), settings },
    });
    expect(await engine.settingsInRestorePoints()).toBeNull();
    await play(1, 30);
    await engine.makeRestorePoint();
    held = undefined;
    await play(2, 30);
    await engine.makeRestorePoint();
    const before = kv.dump();
    const points = (await engine.restorePoints()) as readonly RestorePoint[];
    expect(points).toHaveLength(2);
    expect(await engine.settingsInRestorePoints()).toEqual({
      point: points[1],
      values: { retentionDays: 90 },
    });
    expect(kv.dump()).toEqual(before);
  });
});
