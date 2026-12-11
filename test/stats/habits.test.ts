import { describe, expect, it } from "vitest";
import { createEngine, type Engine } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import { gameHabits, type HabitSummaries } from "../../src/stats/habits";
import { emptySummary, type PeriodSummary } from "../../src/stats/summary";
import { SCENARIOS } from "../../src/testing/scenarios";
import { createSyntheticSource, seedHistory } from "../../src/testing/synthetic";
import { manualTime } from "../../src/testing/time";

async function weekOfPlay(): Promise<Engine> {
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
  return engine;
}

const summariesOf = (engine: Engine): HabitSummaries => ({
  week: engine.summary("week"),
  month: engine.summary("month"),
  all: engine.summary({ from: engine.today() - 729, to: engine.today() }),
});

const game = (patch: Partial<PeriodSummary["games"][number]>) => ({
  appId: 7,
  sessions: 3,
  activeMs: 90_000,
  days: 2,
  lastPlayed: 1_000,
  longestMs: 40_000,
  ...patch,
});

describe("game habits", () => {
  it("reads every played game from the summaries", async () => {
    const engine = await weekOfPlay();
    const summaries = summariesOf(engine);
    for (const played of summaries.all.games) {
      const habits = gameHabits(summaries, played.appId);
      expect(habits?.lastPlayed).toBe(played.lastPlayed);
      expect(habits?.sessions30).toBeGreaterThan(0);
    }
    await engine.dispose();
  });

  it("is unknown for a game the history holds nothing of", async () => {
    const engine = await weekOfPlay();
    expect(gameHabits(summariesOf(engine), 1)).toBeNull();
    await engine.dispose();
  });

  it("counts zero in a window the known game was not played in", () => {
    const empty = emptySummary("week", 0);
    const summaries = {
      week: empty,
      month: { ...emptySummary("month", 0), games: [game({})] },
      all: { ...emptySummary("month", 0), games: [game({ sessions: 9 })] },
    };
    expect(gameHabits(summaries, 7)).toEqual({
      sessions30: 3,
      capturedWeekMs: 0,
      captured30Ms: 90_000,
      activeDays30: 2,
      averageSessionMs: 30_000,
      lastPlayed: 1_000,
    });
  });

  it("has no average without a session in the 30 days", () => {
    const empty = emptySummary("month", 0);
    const summaries = { week: empty, month: empty, all: { ...empty, games: [game({})] } };
    expect(gameHabits(summaries, 7)?.averageSessionMs).toBeNull();
  });
});
