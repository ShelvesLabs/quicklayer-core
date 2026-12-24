import { describe, expect, it } from "vitest";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR } from "../../src/shared/time";
import { replay, SEEDS, stream } from "../helpers";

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

describe("history properties", () => {
  it.each(SEEDS.flatMap((seed) => [[seed, false] as const, [seed, true] as const]))(
    "seed %i (clock jumps: %s): compacting keeps the same sessions",
    async (seed, jumps) => {
      const { events } = stream(seed, jumps, 100);
      const store = await HistoryStore.open(memoryKeyValue(), {
        policy: { retentionDays: 365, rawMaxAgeMs: 365 * DAY },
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
