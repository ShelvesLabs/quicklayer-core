import { describe, expect, it } from "vitest";
import { createEngine } from "../../src/engine/engine";
import type { CaptureSink, CaptureSource } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import { buildSessions } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { emptySummary, summarize } from "../../src/stats/summary";
import { flush } from "../helpers";
import { events, manualTime, T0 } from "../helpers";

/** A source the test drives by hand. */
function manualSource() {
  let sink: CaptureSink | null = null;
  const source: CaptureSource = {
    id: "manual",
    start(s) {
      sink = s;
      return {
        stop: () => {
          sink = null;
        },
      };
    },
  };
  return { source, emit: (...args: Parameters<CaptureSink>) => sink?.(...args) };
}

async function booted() {
  const time = manualTime(T0);
  const src = manualSource();
  const engine = createEngine({
    kv: memoryKeyValue(),
    storage: "memory",
    clock: time.clock,
    scheduler: time.scheduler,
    source: src.source,
  });
  await engine.start();
  return { time, src, engine };
}

const active = { kind: "idle", state: "active" } as const;

describe("summary", () => {
  it("gives the session running now, or none", async () => {
    const { time, src, engine } = await booted();
    expect(engine.current()).toBeNull();
    src.emit({ kind: "app.start", appId: 7, name: "Alpha" });
    src.emit({ kind: "idle", state: "active" });
    await flush();
    time.advance(25 * MINUTE);
    expect(engine.current()).toEqual({
      appId: 7,
      name: "Alpha",
      start: T0,
      activeMs: 25 * MINUTE,
      uncertainMs: 0,
      startUncertain: false,
    });
    // A second game started later is the one running now.
    src.emit({ kind: "app.start", appId: 8, snapshot: true });
    await flush();
    time.advance(MINUTE);
    expect(engine.current()).toMatchObject({ appId: 8, startUncertain: true });
    src.emit({ kind: "app.stop", appId: 8 });
    src.emit({ kind: "app.stop", appId: 7 });
    await flush();
    expect(engine.current()).toBeNull();
    await engine.dispose();
  });

  it("summarizes a period: games by time, overlap counted once, quality", () => {
    // Today: Alpha 10:00–11:00 and Beta 10:30–11:30 (thirty minutes shared); yesterday: Alpha
    // 90 min with unknown idle state; a month ago: Gamma 2 h, outside the week and the month.
    const now = T0;
    const ev = events()
      .start(1, -46 * 24 * 60, 3, "Gamma")
      .add(1, -46 * 24 * 60, active)
      .stop(1, -46 * 24 * 60 + 120, 3)
      .start(2, -24 * 60 - 60, 1, "Alpha")
      .stop(2, -24 * 60 + 30, 1)
      .start(3, -120, 1, "Alpha")
      .add(3, -120, active)
      .start(3, -90, 2, "Beta")
      .stop(3, -60, 1)
      .stop(3, -30, 2)
      .list();
    const built = buildSessions(ev, now, {}, 3);
    const input = { sessions: built.sessions, open: built.open, daily: [], now, tzOffsetMin: 0 };

    const today = summarize({ ...input, period: "today" });
    expect(today).toMatchObject({
      period: "today",
      from: T0 - 12 * HOUR,
      to: now,
      sessions: 2,
      activeMs: 90 * MINUTE,
      overlapMs: 30 * MINUTE,
      uncertainMs: 0,
      quality: "estimated",
      asOf: now,
    });
    // Equal time: the game played last first.
    expect(today.games.map((g) => [g.name, g.activeMs / MINUTE, g.sessions, g.days])).toEqual([
      ["Beta", 60, 1, 1],
      ["Alpha", 60, 1, 1],
    ]);

    const week = summarize({ ...input, period: "week" });
    expect(week.from).toBe(T0 - 12 * HOUR - 6 * DAY);
    expect(week.sessions).toBe(3);
    expect(week.activeMs).toBe(180 * MINUTE);
    expect(week.uncertainMs).toBe(90 * MINUTE);
    expect(week.games.map((g) => [g.name, g.activeMs / MINUTE, g.days])).toEqual([
      ["Alpha", 150, 2],
      ["Beta", 60, 1],
    ]);

    const month = summarize({ ...input, period: "month" });
    expect(month.from).toBe(T0 - 12 * HOUR - 29 * DAY);
    expect(month.sessions).toBe(3);
    expect(month.games.map((g) => g.name)).toEqual(["Alpha", "Beta"]);

    // Yesterday alone: one session measured with an unknown idle state is estimated; a clean one
    // is exact; a folded day counts as exact and joins the games.
    const yesterday = built.sessions.filter((s) => s.name === "Alpha" && s.start < T0 - DAY);
    expect(summarize({ ...input, sessions: yesterday, open: [], period: "week" }).quality).toBe(
      "estimated",
    );
    const clean = built.sessions.filter((s) => s.name === "Beta");
    expect(summarize({ ...input, sessions: clean, open: [], period: "today" })).toMatchObject({
      activeMs: 60 * MINUTE,
      overlapMs: 0,
      quality: "exact",
    });
    const folded = summarize({
      ...input,
      sessions: clean,
      open: [],
      daily: [
        {
          day: Math.floor((T0 - 2 * DAY) / DAY),
          device: "d".repeat(32),
          appId: 4,
          name: "Delta",
          start: T0 - 2 * DAY,
          end: T0 - 2 * DAY + 3 * HOUR,
          sessions: 2,
          activeMs: 3 * HOUR,
          longestMs: 2 * HOUR,
          continued: 1,
        },
      ],
      period: "week",
    });
    expect(folded).toMatchObject({ sessions: 3, activeMs: 4 * HOUR, quality: "exact" });
    expect(folded.games.map((g) => [g.name, g.sessions, g.longestMs / HOUR])).toEqual([
      ["Delta", 2, 2],
      ["Beta", 1, 1],
    ]);

    // An empty period.
    expect(summarize({ ...input, sessions: [], open: [], period: "today" })).toEqual(
      emptySummary("today", now),
    );
    expect(emptySummary("month", now, 180).from).toBe(
      Math.floor((now - 180 * MINUTE) / DAY) * DAY + 180 * MINUTE - 29 * DAY,
    );
  });

  it("answers nothing before start; caches each read", async () => {
    const time = manualTime(T0);
    const src = manualSource();
    const engine = createEngine({
      kv: memoryKeyValue(),
      storage: "memory",
      clock: time.clock,
      scheduler: time.scheduler,
      source: src.source,
    });
    expect(engine.current()).toBeNull();
    expect(engine.summary("week")).toEqual(emptySummary("week", T0));
    await engine.start();
    src.emit({ kind: "app.start", appId: 1, name: "Alpha" });
    src.emit({ kind: "idle", state: "active" });
    await flush();
    const first = engine.summary("today");
    expect(first).toBe(engine.summary("today"));
    expect(engine.summary("week")).not.toBe(first);
    expect(engine.current()).toBe(engine.current());
    time.advance(MINUTE);
    const later = engine.summary("today");
    expect(later).not.toBe(first);
    expect(later.activeMs).toBe(MINUTE);
    src.emit({ kind: "app.stop", appId: 1 });
    await flush();
    // Dropped as short: the change invalidates the reads at once.
    expect(engine.summary("today").sessions).toBe(0);
    expect(engine.current()).toBeNull();
    await engine.dispose();
  });
});
