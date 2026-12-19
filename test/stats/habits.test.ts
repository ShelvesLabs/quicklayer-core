import { describe, expect, it } from "vitest";
import { createEngine, type Engine } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import type { Session } from "../../src/sessions/sessions";
import {
  batteryPerHour,
  batteryUse,
  gameHabits,
  type HabitSummaries,
} from "../../src/stats/habits";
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
      batteryPerHour: null,
    });
  });

  it("has no average without a session in the 30 days", () => {
    const empty = emptySummary("month", 0);
    const summaries = { week: empty, month: empty, all: { ...empty, games: [game({})] } };
    expect(gameHabits(summaries, 7)?.averageSessionMs).toBeNull();
  });

  it("takes the drain rate from the map it is given", () => {
    const empty = emptySummary("month", 0);
    const summaries = { week: empty, month: empty, all: { ...empty, games: [game({})] } };
    expect(gameHabits(summaries, 7, new Map([[7, 12.5]]))?.batteryPerHour).toBe(12.5);
  });
});

const MINUTE = 60_000;

const played = (patch: Partial<Session>): Session =>
  ({
    id: "s",
    appId: 7,
    start: 10 * MINUTE,
    activeMs: 30 * MINUTE,
    idleMs: 0,
    battery: { state: "discharge", from: 80, to: 70 },
    ...patch,
  }) as Session;

describe("battery per hour", () => {
  it("is the percent drained per hour played, over this device's draining sessions", () => {
    const rates = batteryPerHour(
      [
        played({}),
        played({ activeMs: 60 * MINUTE, battery: { state: "discharge", from: 70, to: 50 } }),
        played({ battery: { state: "charge", from: 40, to: 60 } }),
        played({ device: "other", battery: { state: "discharge", from: 90, to: 10 } }),
        played({ battery: undefined }),
        played({ start: 0, battery: { state: "discharge", from: 90, to: 10 } }),
        played({ idleMs: 40 * MINUTE, battery: { state: "discharge", from: 90, to: 10 } }),
      ],
      MINUTE,
    );
    expect(rates).toEqual(new Map([[7, 20]]));
  });

  it("leaves out a game with less than half an hour of readings", () => {
    expect(batteryPerHour([played({ activeMs: 30 * MINUTE - 1 })], 0).size).toBe(0);
  });

  it("sums the use of this device's draining sessions, and is null without one", () => {
    const use = batteryUse([played({}), played({ appId: 8 }), played({ device: "other" })]);
    expect(use).toEqual({ percent: 20, playedMs: 60 * MINUTE });
    expect(batteryUse([played({ battery: { state: "charge", from: 10, to: 30 } })])).toBeNull();
  });

  it("counts a session that charged in between for its use and its time off power", () => {
    const mixed = played({
      activeMs: 60 * MINUTE,
      battery: { state: "charge", from: 80, to: 72, used: 17, usedMs: 28 * MINUTE },
    });
    expect(batteryUse([mixed])).toEqual({ percent: 17, playedMs: 28 * MINUTE });
    const rates = batteryPerHour([mixed, played({ appId: 7 })], 0);
    expect(rates.get(7)).toBeCloseTo(((17 + 10) / (28 + 30)) * 60, 1);
  });
});
