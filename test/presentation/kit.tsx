import { act } from "react";
import {
  createEngine,
  createI18n,
  type EngineOptions,
  type EngineSettings,
  type LocaleSource,
  memoryKeyValue,
} from "../../src/index";
import { CATALOGS } from "../../src/presentation/index";
import { createSyntheticSource, manualTime, SCENARIOS, seedHistory } from "../../src/testing/index";
import { flush } from "../helpers";

/** An engine over a scenario, started, with the clock and storage the test drives. */
export async function startedEngine(
  scenarioId = "week-of-play",
  settings?: Partial<EngineSettings>,
  data?: EngineOptions["data"],
) {
  const time = manualTime();
  const kv = memoryKeyValue();
  const scenario = SCENARIOS[scenarioId];
  const engine = createEngine({
    kv,
    storage: "persistent",
    source: createSyntheticSource(scenario, time),
    clock: time.clock,
    scheduler: time.scheduler,
    settings,
    beforeCapture: (history, now) => seedHistory(history, scenario, now),
    ...(data && { data }),
  });
  await act(async () => {
    await engine.start();
    await flush();
  });
  return { engine, time, kv };
}

/** The shared texts following a language the test changes by hand. */
export function languages(initial = "en-US") {
  let tag = initial;
  const listeners = new Set<(tag: string) => void>();
  const source: LocaleSource = {
    current: () => tag,
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const i18n = createI18n({ source, catalogs: CATALOGS });
  const change = (next: string) =>
    act(async () => {
      tag = next;
      for (const listener of [...listeners]) listener(next);
    });
  return { i18n, change };
}
