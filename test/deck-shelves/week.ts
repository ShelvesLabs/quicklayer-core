// An engine over a synthetic week of play, on a manual clock.
import { createEngine } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import { SCENARIOS } from "../../src/testing/scenarios";
import { createSyntheticSource, seedHistory } from "../../src/testing/synthetic";
import { manualTime } from "../../src/testing/time";

export async function weekOfPlay() {
  const time = manualTime();
  const week = SCENARIOS["week-of-play"];
  const engine = createEngine({
    kv: memoryKeyValue(),
    storage: "memory",
    source: createSyntheticSource(week, time),
    clock: time.clock,
    scheduler: time.scheduler,
    beforeCapture: (history, now) => seedHistory(history, week, now),
  });
  await engine.start();
  return { engine, time };
}
