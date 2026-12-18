// An engine over a scripted history, such as a synthetic week of play, on a manual clock.
import { createEngine } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import { SCENARIOS } from "../../src/testing/scenarios";
import { createSyntheticSource, type Scenario, seedHistory } from "../../src/testing/synthetic";
import { manualTime } from "../../src/testing/time";

export async function played(scenario: Scenario) {
  const time = manualTime();
  const engine = createEngine({
    kv: memoryKeyValue(),
    storage: "memory",
    source: createSyntheticSource(scenario, time),
    clock: time.clock,
    scheduler: time.scheduler,
    beforeCapture: (history, now) => seedHistory(history, scenario, now),
  });
  await engine.start();
  return { engine, time };
}

export const weekOfPlay = () => played(SCENARIOS["week-of-play"]);
