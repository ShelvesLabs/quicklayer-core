import { explain } from "../../src/explanation/explain";
import { describe, expect, it, vi } from "vitest";
import { createSyntheticSource } from "../../src/testing/synthetic";
import { SCENARIOS } from "../../src/testing/scenarios";
import { seedHistory } from "../../src/testing/synthetic";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import { rank } from "../../src/ranking/ranker";
import type { CaptureSignal } from "../../src/sessions/events";
import { MINUTE } from "../../src/shared/time";
import { manualTime, T0 } from "../helpers";

async function scenarioView(id: string) {
  const store = await HistoryStore.open(memoryKeyValue());
  await seedHistory(store, SCENARIOS[id], T0);
  await store.startRun();
  const time = manualTime(T0);
  const handle = createSyntheticSource(SCENARIOS[id], {
    clock: time.clock,
    scheduler: time.scheduler,
  }).start((signal, at) => void store.append(signal, at ?? T0, 0));
  await store.flush();
  handle?.stop();
  const view = store.view(T0);
  return { view, result: rank({ sessions: view.sessions, open: view.open, now: T0 }) };
}

describe("scenarios", () => {
  it("week-of-play: current game first, then regulars, no accidental launch", async () => {
    const { view, result } = await scenarioView("week-of-play");
    expect(view.sessions.some((s) => s.name === "Pocket Raceway")).toBe(false);
    expect(result.cards.map((c) => c.name)).toEqual([
      "Sunpatch Farm",
      "Starfall Tactics",
      "Moss Valley",
    ]);
    expect(explain(result.cards[0].evidence, result.cards[0].place)).toBe("42 min so far");
    expect(explain(result.cards[1].evidence, result.cards[1].place)).toBe(
      "Played 4 times this week · about 4.5 h in total",
    );
  });

  it("thin-evidence and first-run stay quiet", async () => {
    expect((await scenarioView("thin-evidence")).result.empty).toBe("thin-evidence");
    expect((await scenarioView("first-run")).result.empty).toBe("no-data");
  });

  it("on-the-go: shortcut on battery, game charging, a lost resume, a repeated start", async () => {
    const { view } = await scenarioView("on-the-go");
    expect(
      view.sessions.map((s) => [
        s.name,
        s.activeMs / MINUTE,
        s.battery?.state ?? null,
        s.flags.suspendUncertain === true,
      ]),
    ).toEqual([
      ["Night Courier", 60, null, true],
      ["Pixel Garden", 50, "discharge", false],
      ["Moss Valley", 45, "charge", false],
    ]);
    expect(view.sessions[1]).toMatchObject({ appId: 4241608999, battery: { from: 80, to: 62 } });
  });

  it("crash-recovery continues the interrupted session", async () => {
    const { view } = await scenarioView("crash-recovery");
    expect(view.open).toHaveLength(1);
    expect(view.open[0].activeMs).toBe(50 * MINUTE);
  });

  it("sleep-resume splits at the overnight sleep only", async () => {
    const { view } = await scenarioView("sleep-resume");
    expect(view.sessions.map((s) => [s.endReason, s.resumed, s.interruptions])).toEqual([
      ["suspend", false, 1],
      ["stop", true, 0],
    ]);
  });

  it("schedules future live signals and cancels them on stop", () => {
    const time = manualTime(T0);
    const scenario = {
      id: "t",
      description: "",
      history: [],
      live: [{ offsetMs: 10 * MINUTE, signal: { kind: "checkpoint" } as CaptureSignal }],
    };
    const sink = vi.fn();
    const handle = createSyntheticSource(scenario, {
      clock: time.clock,
      scheduler: time.scheduler,
    }).start(sink);
    expect(time.pending).toBe(1);
    handle?.stop();
    handle?.stop();
    expect(time.pending).toBe(0);
    time.advance(20 * MINUTE);
    expect(sink).not.toHaveBeenCalled();
  });

  it("busy-month: six cards, five without the running game", async () => {
    const { view } = await scenarioView("busy-month");
    const names = (showCurrent: boolean) =>
      rank({ sessions: view.sessions, open: view.open, now: T0 }, { showCurrent }).cards.map(
        (c) => c.name,
      );
    const others = [
      "Starfall Tactics",
      "Hollow Lantern",
      "Moss Valley",
      "Pocket Raceway",
      "Night Courier",
    ];
    expect(names(true)).toEqual(["Sunpatch Farm", ...others]);
    expect(names(false)).toEqual(others);
  });
});
