import type { Clock, Scheduler } from "../engine/engine";

/** Fixed reference time for deterministic tests: 2026-10-15T12:00:00Z. */
export const T0 = Date.UTC(2026, 9, 15, 12, 0, 0);

/** A manual clock and scheduler: time moves only when the test says so; every timer callback is a counted wakeup. */
export function manualTime(start = T0) {
  let now = start;
  let mono = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let wakeups = 0;
  // A UTC calendar: the offset is zero, as a system clock in UTC would say.
  const clock: Clock = { now: () => now, mono: () => mono, tzOffsetMin: () => 0 };
  const scheduler: Scheduler = {
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: mono + ms, fn });
      return id;
    },
    clearTimeout(handle) {
      timers.delete(handle as number);
    },
  };
  return {
    clock,
    scheduler,
    get wakeups() {
      return wakeups;
    },
    get pending() {
      return timers.size;
    },
    /** Advances both clocks, firing due timers in order. */
    advance(ms: number) {
      const end = mono + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, t]) => t.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now += due[1].at - mono;
        mono = due[1].at;
        wakeups++;
        due[1].fn();
      }
      now += end - mono;
      mono = end;
    },
    /** Moves only the wall clock (a clock change). */
    jumpWall(ms: number) {
      now += ms;
    },
  };
}
