import { describe, expect, it } from "vitest";
import { fitQuota, foldOldest, type Retained } from "../../src/history/retention";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR } from "../../src/shared/time";
import { T0 } from "../helpers";

const scope = { rebuilt: new Set<string>(), device: "d".repeat(32), tzOffsetMin: 0 };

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
    const rebuilt = { ...scope, rebuilt: new Set(["a", "b", "c"]) };
    const start = month();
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
