import { describe, expect, it } from "vitest";
import { buildSessions } from "../../src/sessions/sessions";
import { overlapMs, totalActiveMs } from "../../src/sessions/sessions";
import { HOUR, MINUTE } from "../../src/shared/time";
import { events, T0 } from "../helpers";

const active = { kind: "idle", state: "active" } as const;

describe("totals", () => {
  it("counts the time two games ran at once once, and reports it", () => {
    // Alpha 0–60, Beta 30–90: thirty minutes shared.
    const overlapping = events()
      .start(1, 0, 1)
      .add(1, 0, active)
      .start(1, 30, 2)
      .stop(1, 60, 1)
      .stop(1, 90, 2)
      .list();
    const { sessions } = buildSessions(overlapping, T0 + 2 * HOUR);
    expect(sessions.map((s) => s.activeMs)).toEqual([HOUR, HOUR]);
    expect(overlapMs(sessions)).toBe(30 * MINUTE);
    expect(totalActiveMs(sessions)).toEqual({ activeMs: 90 * MINUTE, overlapMs: 30 * MINUTE });

    // Apart: nothing shared.
    const apart = events()
      .start(1, 0, 1)
      .add(1, 0, active)
      .stop(1, 60, 1)
      .start(1, 120, 2)
      .stop(1, 150, 2)
      .list();
    const separate = buildSessions(apart, T0 + 3 * HOUR).sessions;
    expect(totalActiveMs(separate)).toEqual({ activeMs: 90 * MINUTE, overlapMs: 0 });

    // One game's sessions never overlap; a game inside another's span counts once in full.
    const nested = events()
      .start(1, 0, 1)
      .add(1, 0, active)
      .start(1, 10, 2)
      .stop(1, 40, 2)
      .start(1, 50, 2)
      .stop(1, 80, 2)
      .stop(1, 120, 1)
      .list();
    const inside = buildSessions(nested, T0 + 3 * HOUR).sessions;
    expect(inside.map((s) => [s.appId, s.activeMs / MINUTE])).toEqual([
      [1, 120],
      [2, 30],
      [2, 30],
    ]);
    expect(totalActiveMs(inside)).toEqual({ activeMs: 120 * MINUTE, overlapMs: 60 * MINUTE });
    expect(totalActiveMs([])).toEqual({ activeMs: 0, overlapMs: 0 });
  });
});
