import { describe, expect, it } from "vitest";
import { fitQuota, foldOldest, type Retained, withoutSpare } from "../../src/history/retention";
import type { CaptureSignal } from "../../src/sessions/events";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR } from "../../src/shared/time";
import { events, T0 } from "../helpers";

const scope = { live: [], device: "d".repeat(32), tzOffsetMin: 0 };

function played(id: string, daysAgo: number): Session {
  const start = T0 - daysAgo * DAY;
  return {
    id,
    appId: 101,
    start,
    end: start + HOUR,
    activeMs: HOUR,
    idleMs: 0,
    uncertainMs: 0,
    interruptions: 0,
    restarts: 0,
    resumed: false,
    endReason: "stop",
    flags: {},
    firstSeq: 0,
    lastSeq: 1,
    originSeq: 0,
  };
}

const month = (): Retained => ({
  stored: [played("a", 20), played("b", 5), played("c", 1)],
  daily: [],
  corrections: [{ sessionId: "a", activeMs: HOUR / 2, at: T0 }],
  revisions: [],
  retired: new Set(),
});

describe("retention rules", () => {
  it("folds the oldest sessions with their corrections into daily totals", () => {
    const { retained, folded } = foldOldest(month(), 1, scope);
    expect(folded).toBe(1);
    expect(retained.stored.map((s) => s.id)).toEqual(["b", "c"]);
    expect(retained.corrections).toEqual([]);
    expect(retained.daily).toHaveLength(1);
    expect(retained.daily[0]?.activeMs).toBe(HOUR / 2);
  });

  it("never folds a session still rebuilt from raw events", () => {
    const start = month();
    const rebuilt = { ...scope, live: start.stored };
    expect(foldOldest(start, 3, rebuilt)).toEqual({ retained: start, folded: 0 });
  });

  it("folds only what ended before the limit it is given", () => {
    const { retained } = foldOldest(month(), 3, scope, T0 - 3 * DAY);
    expect(retained.stored.map((s) => s.id)).toEqual(["c"]);
  });

  it("over the quota folds the week-old sessions before touching recent ones", () => {
    const sizeOf = (r: Retained) => r.stored.length;
    const { retained, folded, deleted } = fitQuota(month(), sizeOf, 2, T0, scope);
    expect(retained.stored.map((s) => s.id)).toEqual(["b", "c"]);
    expect([folded, deleted]).toEqual([1, 0]);
  });

  it("drops the oldest daily totals only once every session is folded", () => {
    const sizeOf = (r: Retained) => r.stored.length + r.daily.length;
    const { retained, folded, deleted } = fitQuota(month(), sizeOf, 1, T0, scope);
    expect(retained.stored).toEqual([]);
    expect(folded).toBe(3);
    expect(deleted).toBe(2);
    expect(retained.daily.map((d) => d.start)).toEqual([T0 - DAY]);
  });
});

const CHECKPOINT: CaptureSignal = { kind: "checkpoint" };
const battery = (level: number, charging = false): CaptureSignal => ({
  kind: "battery",
  level,
  charging,
});

/** The signals in the order written, each `[minute, signal]`; returns the minutes left. */
function left(...signals: [number, CaptureSignal][]): number[] {
  const log = events();
  for (const [minute, signal] of signals) log.add(1, minute, signal);
  return withoutSpare(log.list()).map((e) => (e.at - T0) / 60_000);
}

describe("what a full raw log lets go of", () => {
  it("drops a checkpoint its battery sample stands for", () => {
    const log = events().start(1, 0).add(1, 5, CHECKPOINT).add(1, 5, battery(80)).stop(1, 9);
    expect(withoutSpare(log.list()).map((e) => e.kind)).toEqual([
      "app.start",
      "battery",
      "app.stop",
    ]);
  });

  it("drops the samples between two that tell the same use", () => {
    expect(left([0, battery(80)], [5, battery(79)], [10, battery(79)], [15, battery(77)])).toEqual([
      0, 15,
    ]);
    const charging = [80, 82, 81, 85].map((level, i): [number, CaptureSignal] => [
      i * 5,
      battery(level, true),
    ]);
    expect(left(...charging)).toEqual([0, 15]);
  });

  it("drops the checkpoints between two others", () => {
    expect(left([0, CHECKPOINT], [5, CHECKPOINT], [10, CHECKPOINT], [15, CHECKPOINT])).toEqual([
      0, 15,
    ]);
  });

  it("keeps a sample where the level rises off power or the supply changes", () => {
    expect(left([0, battery(80)], [5, battery(81)], [10, battery(80)])).toEqual([0, 5, 10]);
    expect(left([0, battery(80)], [5, battery(80, true)], [10, battery(80, true)])).toEqual([
      0, 5, 10,
    ]);
  });

  it("keeps what stands next to a sleep, a clock change, a restart or another signal", () => {
    const slept = events().add(1, 0, CHECKPOINT).add(1, 5, CHECKPOINT).add(1, 600, CHECKPOINT, 10);
    expect(withoutSpare(slept.list())).toHaveLength(3);
    const back = events().add(1, 10, CHECKPOINT, 0).add(1, 5, CHECKPOINT).add(1, 0, CHECKPOINT, 10);
    expect(withoutSpare(back.list())).toHaveLength(3);
    const restarted = events().add(1, 0, CHECKPOINT).add(1, 5, CHECKPOINT).add(2, 10, CHECKPOINT);
    expect(withoutSpare(restarted.list())).toHaveLength(3);
    expect(left([0, CHECKPOINT], [5, CHECKPOINT], [10, { kind: "suspend" }])).toEqual([0, 5, 10]);
  });
});
