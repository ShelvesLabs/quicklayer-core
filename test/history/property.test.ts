import { describe, expect, it } from "vitest";
import { withoutSpare } from "../../src/history/retention";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { RawEvent } from "../../src/sessions/events";
import { buildSessions, type Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { replay, rng, SEEDS, stream } from "../helpers";

/** What must not change in a session. With clock jumps the absolute times of rebuilt sessions
 *  may re-anchor to the wall clock; durations may not change. */
function keysOf(jumps: boolean) {
  const key = (s: Session) =>
    [
      s.id,
      s.activeMs,
      s.idleMs,
      s.uncertainMs,
      s.interruptions,
      ...(jumps ? [] : [s.start, s.end]),
    ].join("|");
  return (list: Session[]) => (jumps ? list.map(key).sort() : list.map(key));
}

/** The checkpoints and battery samples an open game leaves after one of its signals. */
function marksAfter({ seq, run, at, mono }: RawEvent, r: () => number, level: number): RawEvent[] {
  const marks: RawEvent[] = [];
  const count = Math.floor(r() * 6);
  for (let mark = 1; mark <= count; mark++) {
    const stamp = { seq, run, at: at + mark * MINUTE, mono: mono + mark * MINUTE };
    marks.push({ kind: "checkpoint", ...stamp });
    if (r() < 0.8)
      marks.push({ kind: "battery", level: level - mark, charging: r() < 0.2, ...stamp });
  }
  return marks;
}

/** The stream with those marks between its signals, numbered again, the level going up and
 *  down along it. */
function withMarks(events: readonly RawEvent[], seed: number): RawEvent[] {
  const r = rng(seed);
  return events
    .flatMap((event) => [event, ...marksAfter(event, r, 10 + Math.floor(r() * 90))])
    .map((event, i) => ({ ...event, seq: i + 1 }));
}

describe("history properties", () => {
  it.each(SEEDS.flatMap((seed) => [[seed, false] as const, [seed, true] as const]))(
    "seed %i (clock jumps: %s): a full raw log lets go of nothing a session reads",
    (seed, jumps) => {
      const { events, now, lastRun } = stream(seed, jumps, 100);
      const full = withMarks(events, seed);
      const thin = withoutSpare(full);
      expect(thin.length).toBeLessThan(full.length);
      expect(buildSessions(thin, now, {}, lastRun)).toEqual(buildSessions(full, now, {}, lastRun));
    },
  );

  it.each(SEEDS.flatMap((seed) => [[seed, false] as const, [seed, true] as const]))(
    "seed %i (clock jumps: %s): compacting keeps the same sessions",
    async (seed, jumps) => {
      const { events } = stream(seed, jumps, 100);
      const store = await HistoryStore.open(memoryKeyValue(), {
        policy: { retentionDays: 365 },
      });
      await replay(store, events);
      const now = events[events.length - 1].at + HOUR;
      const keys = keysOf(jumps);
      const before = store.view(now);
      await store.compact(now);
      const after = store.view(now);
      expect(keys(after.sessions)).toEqual(keys(before.sessions));
      expect(keys(after.open)).toEqual(keys(before.open));
      await store.compact(now + 7 * DAY);
      const later = new Set(store.view(now + 7 * DAY).sessions.map((s) => s.id));
      for (const s of before.sessions) expect(later.has(s.id)).toBe(true);
    },
  );
});
