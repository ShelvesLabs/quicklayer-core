import { describe, expect, it } from "vitest";
import type { DailyAggregate } from "../../src/history/records";
import { buildSessions } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { timePlayed } from "../../src/stats/time-played";
import { events, T0 } from "../helpers";

const active = { kind: "idle", state: "active" } as const;

const clean = () =>
  buildSessions(events().start(1, 0, 1).add(1, 0, active).stop(1, 60, 1).list(), T0 + 2 * HOUR)
    .sessions;

const folded = (over: Partial<DailyAggregate> = {}): DailyAggregate => ({
  appId: 2,
  day: Math.floor((T0 - DAY) / DAY),
  device: "d".repeat(32),
  start: T0 - DAY,
  end: T0 - DAY + 2 * HOUR,
  sessions: 2,
  activeMs: 2 * HOUR,
  longestMs: HOUR,
  continued: 0,
  ...over,
});

describe("time played", () => {
  it("adds daily totals to the sessions' time and leaves them out of the overlap", () => {
    expect(timePlayed(clean(), [folded()])).toEqual({
      activeMs: 3 * HOUR,
      overlapMs: 0,
      estimated: false,
      corrected: false,
    });
  });

  it("tells a daily total with a time the user set", () => {
    expect(timePlayed([], [folded({ corrected: 1 })]).corrected).toBe(true);
  });

  it("tells a corrected session apart from an uncertain one", () => {
    const [session] = clean();
    const set = { ...session, activeMs: 45 * MINUTE, corrected: { observedMs: HOUR, at: T0 } };
    expect(timePlayed([set], [])).toMatchObject({ estimated: false, corrected: true });
    expect(timePlayed([{ ...session, uncertainMs: MINUTE }], [])).toMatchObject({
      estimated: true,
      corrected: false,
    });
  });
});
