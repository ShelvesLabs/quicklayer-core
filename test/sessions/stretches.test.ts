import { describe, expect, it } from "vitest";
import type { PowerSample } from "../../src/power/power";
import { type BatteryReading, buildSessions } from "../../src/sessions/sessions";
import { MAX_STRETCHES, type PowerStretch } from "../../src/sessions/stretches";
import { HOUR, MINUTE } from "../../src/shared/time";
import { events, rng, SEEDS, T0 } from "../helpers";

type Read = PowerSample & { readonly changed?: true };
type Timed = readonly [minute: number, read: Read];

const active = { kind: "idle", state: "active" } as const;
const at = (minute: number) => T0 + minute * MINUTE;
const on = (level: number, more: Partial<Read> = {}): Read => ({
  supply: "battery",
  level,
  ...more,
});
const plugged = (level: number, more: Partial<Read> = {}): Read => ({
  supply: "external",
  level,
  ...more,
});
const wh = (value: number, scope: "battery" | "processor" = "battery") => ({
  energy: { value, scope },
});

/** One game from minute 0 to `end`, with the readings between. */
function played(timeline: readonly Timed[], end = 60) {
  const ev = events().start(1, 0).add(1, 0, active);
  for (const [minute, read] of timeline) ev.add(1, minute, { kind: "power", ...read });
  return buildSessions(ev.stop(1, end).list(), T0 + 6 * HOUR).sessions[0];
}

const stretchesOf = (timeline: readonly Timed[], end?: number) =>
  played(timeline, end).stretches ?? [];
const sum = (stretches: readonly PowerStretch[], read: (s: PowerStretch) => number) =>
  stretches.reduce((total, s) => total + read(s), 0);
const supplies = (stretches: readonly PowerStretch[]) => stretches.map((s) => s.supply);

describe("a session's stretches", () => {
  it("are one, from the first reading to the last, under one supply", () => {
    expect(
      stretchesOf([
        [0, on(80)],
        [30, on(71)],
        [60, on(64)],
      ]),
    ).toEqual([
      { supply: "battery", start: at(0), ms: 60 * MINUTE, activeMs: 60 * MINUTE, from: 80, to: 64 },
    ]);
  });

  it("are dated with their session once the clock was set", () => {
    const ev = events()
      .start(1, 0, 2)
      .add(1, 90, { kind: "checkpoint" }, 30)
      .stop(1, 100, 2, 40)
      .add(1, 120, { kind: "app.start", appId: 1 }, 60)
      .add(1, 130, { kind: "power", ...on(80) }, 70)
      .add(1, 160, { kind: "power", ...on(70) }, 100)
      .add(1, 170, { kind: "app.stop", appId: 1 }, 110);
    const session = buildSessions(ev.list(), T0 + 6 * HOUR).sessions.at(-1);
    expect(session).toMatchObject({ start: at(120), stretches: [{ start: at(130) }] });
  });

  it("are not there for a session read through the battery signal alone", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 1, { kind: "battery", level: 80, charging: false })
      .add(1, 59, { kind: "battery", level: 70, charging: false });
    const [session] = buildSessions(ev.stop(1, 60).list(), T0 + 6 * HOUR).sessions;
    expect(session.battery).toEqual({ state: "discharge", from: 80, to: 70 });
    expect(session).not.toHaveProperty("stretches");
  });

  it("start again at each reading of another supply, the time between left to neither", () => {
    const stretches = stretchesOf([
      [0, on(80)],
      [10, on(74)],
      [20, plugged(76)],
      [30, plugged(85)],
      [40, on(83)],
      [60, on(72)],
    ]);
    expect(stretches).toEqual([
      { supply: "battery", start: at(0), ms: 10 * MINUTE, activeMs: 10 * MINUTE, from: 80, to: 74 },
      {
        supply: "external",
        start: at(20),
        ms: 10 * MINUTE,
        activeMs: 10 * MINUTE,
        from: 76,
        to: 85,
      },
      {
        supply: "battery",
        start: at(40),
        ms: 20 * MINUTE,
        activeMs: 20 * MINUTE,
        from: 83,
        to: 72,
      },
    ]);
  });

  it("go up to a change the source told of", () => {
    const stretches = stretchesOf([
      [0, on(80)],
      [10, on(74)],
      [13, plugged(72, { changed: true })],
      [20, plugged(80)],
      [31, on(84, { changed: true })],
      [60, on(70)],
    ]);
    expect(stretches.map((s) => [s.supply, s.start, s.ms, s.from, s.to])).toEqual([
      ["battery", at(0), 13 * MINUTE, 80, 72],
      ["external", at(13), 18 * MINUTE, 72, 84],
      ["battery", at(31), 29 * MINUTE, 84, 70],
    ]);
    expect(sum(stretches, (s) => s.ms)).toBe(60 * MINUTE);
  });

  it("leave the power read at a change to the supply it changed to", () => {
    const drawing = (value: number) => ({ power: { value, scope: "system" } }) as const;
    const stretches = stretchesOf([
      [0, on(80, drawing(10))],
      [10, on(74, drawing(12))],
      [13, plugged(72, { changed: true, ...drawing(31) })],
      [20, plugged(80, drawing(29))],
      [31, { supply: "battery", level: 84, changed: true }],
      [60, on(70, drawing(9))],
    ]);
    expect(stretches.map((s) => [s.supply, s.to, s.power?.value])).toEqual([
      ["battery", 72, 11],
      ["external", 84, 30],
      ["battery", 70, undefined],
    ]);
  });

  it("start again on the battery when the level rose: it was charged in between", () => {
    const stretches = stretchesOf([
      [0, on(80)],
      [20, on(75)],
      [40, on(79)],
      [60, on(70)],
    ]);
    expect(stretches.map((s) => [s.supply, s.from, s.to, s.activeMs])).toEqual([
      ["battery", 80, 75, 20 * MINUTE],
      ["battery", 79, 70, 20 * MINUTE],
    ]);
  });

  it("tell a backup supply and an unknown one from the others", () => {
    const stretches = stretchesOf([
      [0, { supply: "external" }],
      [20, { supply: "ups", level: 90 }],
      [40, { supply: "unknown" }],
      [60, { supply: "unknown" }],
    ]);
    expect(supplies(stretches)).toEqual(["external", "ups", "unknown"]);
    expect(stretches[0]).toEqual({ supply: "external", start: at(0), ms: 0, activeMs: 0 });
    expect(stretches[2].ms).toBe(20 * MINUTE);
  });
});

describe("a sleep", () => {
  const slept = (minutes: number) =>
    events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 0, { kind: "power", ...on(80) })
      .add(1, 10, { kind: "power", ...on(76) })
      .add(1, 12, { kind: "suspend" })
      .add(1, 12 + minutes, { kind: "resume" }, 12)
      .add(1, 12 + minutes, { kind: "power", ...on(75) }, 12)
      .add(1, 30 + minutes, { kind: "power", ...on(68) }, 30)
      .stop(1, 30 + minutes, 1, 30);

  it("is a stretch of its own, with no play and no level", () => {
    const [session] = buildSessions(slept(20).list(), T0 + 6 * HOUR).sessions;
    expect(session.stretches).toEqual([
      { supply: "battery", start: at(0), ms: 10 * MINUTE, activeMs: 10 * MINUTE, from: 80, to: 76 },
      { supply: "asleep", start: at(12), ms: 20 * MINUTE, activeMs: 0 },
      {
        supply: "battery",
        start: at(32),
        ms: 18 * MINUTE,
        activeMs: 18 * MINUTE,
        from: 75,
        to: 68,
      },
    ]);
    expect(session.activeMs).toBe(30 * MINUTE);
  });

  it("long enough to end the session leaves each one its own stretches", () => {
    const sessions = buildSessions(slept(3 * 60).list(), T0 + 6 * HOUR).sessions;
    expect(sessions.map((s) => s.endReason)).toEqual(["suspend", "stop"]);
    expect(sessions.map((s) => supplies(s.stretches ?? []))).toEqual([["battery"], ["battery"]]);
    expect(sessions[1].stretches?.[0]).toMatchObject({
      start: sessions[1].start,
      from: 75,
      to: 68,
    });
  });

  it("adds no stretch to a session no power was read in", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 12, { kind: "suspend" })
      .add(1, 32, { kind: "resume" }, 12)
      .stop(1, 50, 1, 30);
    expect(buildSessions(ev.list(), T0 + 6 * HOUR).sessions[0]).not.toHaveProperty("stretches");
  });
});

describe("what a stretch measures", () => {
  it("has no level when a reading of it had none, and never a zero in its place", () => {
    const [gone] = stretchesOf([
      [0, on(80)],
      [30, { supply: "battery" }],
      [60, on(64)],
    ]);
    expect(gone).toEqual({
      supply: "battery",
      start: at(0),
      ms: 60 * MINUTE,
      activeMs: 60 * MINUTE,
    });
    const [never] = stretchesOf([
      [0, { supply: "battery" }],
      [60, { supply: "battery" }],
    ]);
    expect(Object.values(never)).not.toContain(undefined);
    expect(never).not.toHaveProperty("from");
  });

  it("is the energy the battery lost while it fed the device", () => {
    const stretches = stretchesOf([
      [0, on(80, wh(32))],
      [30, on(70, wh(28.1))],
      [40, plugged(72, wh(28.8))],
      [60, plugged(90, wh(36))],
    ]);
    expect(stretches[0].energy).toEqual({ value: 3.9, scope: "battery" });
    expect(stretches[1]).not.toHaveProperty("energy");
  });

  it("is what the battery lost from end to end, a reading a little above the last included", () => {
    const steady = stretchesOf([
      [0, on(80, wh(32))],
      [20, on(80, wh(32.06))],
      [40, on(78, wh(31.2))],
      [60, on(78, wh(31.25))],
    ]);
    expect(steady).toHaveLength(1);
    expect(steady[0].energy).toEqual({ value: 0.75, scope: "battery" });
    const more = stretchesOf([
      [0, on(80, wh(32))],
      [60, on(80, wh(32.1))],
    ]);
    expect(more[0]).toMatchObject({ from: 80, to: 80 });
    expect(more[0]).not.toHaveProperty("energy");
  });

  it("is what another part's count grew by, whatever the supply", () => {
    const read = (value: number): Read => ({ supply: "external", ...wh(value, "processor") });
    const [stretch] = stretchesOf([
      [0, read(1000.25)],
      [30, read(1010)],
      [60, read(1021.5)],
    ]);
    expect(stretch.energy).toEqual({ value: 21.25, scope: "processor" });
  });

  it("has no energy from one reading, a count that went back or a scope that changed", () => {
    const counted = (value: number): Read => ({ supply: "external", ...wh(value, "processor") });
    expect(stretchesOf([[30, counted(5)]])[0]).not.toHaveProperty("energy");
    const back = stretchesOf([
      [0, counted(900)],
      [30, counted(12)],
      [60, counted(40)],
    ]);
    expect(back).toHaveLength(1);
    expect(back[0]).not.toHaveProperty("energy");
    const mixed = stretchesOf([
      [0, on(80, wh(30))],
      [30, on(75, wh(500, "processor"))],
      [60, on(70, wh(26))],
    ]);
    expect(mixed[0]).toMatchObject({ from: 80, to: 70 });
    expect(mixed[0]).not.toHaveProperty("energy");
  });

  it("is the mean of the power read, marked when any of it was estimated", () => {
    const drew = (value: number, estimated?: true): Read => ({
      supply: "external",
      power: { value, scope: "processor", ...(estimated && { estimated }) },
    });
    const [measured] = stretchesOf([
      [0, drew(30)],
      [30, drew(41)],
      [60, drew(35.5)],
    ]);
    expect(measured.power).toEqual({ value: 35.5, scope: "processor" });
    const [partly] = stretchesOf([
      [0, drew(30)],
      [60, drew(40, true)],
    ]);
    expect(partly.power).toEqual({ value: 35, scope: "processor", estimated: true });
    const [lost] = stretchesOf([
      [0, drew(30)],
      [30, { supply: "external" }],
      [60, drew(40)],
    ]);
    expect(lost).not.toHaveProperty("power");
  });
});

describe("clocks and restarts", () => {
  it("keep the stretches in order when the wall clock goes back", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 0, { kind: "power", ...on(80) })
      .add(1, 20, { kind: "power", ...on(75) })
      .add(1, -100, { kind: "power", ...plugged(77) }, 40)
      .add(1, -80, { kind: "power", ...plugged(90) }, 60)
      .stop(1, -80, 1, 60);
    const [session] = buildSessions(ev.list(), T0 + 6 * HOUR).sessions;
    expect(session.activeMs).toBe(60 * MINUTE);
    expect(session.stretches).toEqual([
      { supply: "battery", start: at(0), ms: 20 * MINUTE, activeMs: 20 * MINUTE, from: 80, to: 75 },
      {
        supply: "external",
        start: at(40),
        ms: 20 * MINUTE,
        activeMs: 20 * MINUTE,
        from: 77,
        to: 90,
      },
    ]);
  });

  it("start another stretch after a restart of the edition", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 0, { kind: "power", ...on(80) })
      .add(1, 10, { kind: "power", ...on(77) })
      .add(2, 14, { kind: "app.start", appId: 1 }, 0)
      .add(2, 14, { kind: "power", ...on(76) }, 0)
      .add(2, 40, { kind: "power", ...on(70) }, 26)
      .stop(2, 40, 1, 26);
    const [session] = buildSessions(ev.list(), T0 + 6 * HOUR, {}, 2).sessions;
    expect(session.stretches?.map((s) => [s.start, s.ms, s.from, s.to])).toEqual([
      [at(0), 10 * MINUTE, 80, 77],
      [at(14), 26 * MINUTE, 76, 70],
    ]);
  });

  it("go on through a quick restart of the game", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 0, { kind: "power", ...on(80) })
      .add(1, 20, { kind: "power", ...on(75) })
      .stop(1, 20)
      .start(1, 21)
      .add(1, 21, { kind: "power", ...on(75) })
      .add(1, 50, { kind: "power", ...on(66) })
      .stop(1, 50);
    const [session] = buildSessions(ev.list(), T0 + 6 * HOUR).sessions;
    expect(session.restarts).toBe(1);
    expect(session.stretches).toEqual([
      { supply: "battery", start: at(0), ms: 50 * MINUTE, activeMs: 49 * MINUTE, from: 80, to: 66 },
    ]);
  });

  it("are each game's own when two are played at once", () => {
    const ev = events()
      .start(1, 0, 1)
      .add(1, 0, active)
      .add(1, 0, { kind: "power", ...on(80) })
      .start(1, 20, 2)
      .add(1, 20, { kind: "power", ...on(74) })
      .stop(1, 40, 1)
      .add(1, 60, { kind: "power", ...on(60) })
      .stop(1, 60, 2);
    const sessions = buildSessions(ev.list(), T0 + 6 * HOUR).sessions;
    expect(sessions.map((s) => s.stretches?.map((x) => [x.start, x.ms, x.from, x.to]))).toEqual([
      [[at(0), 20 * MINUTE, 80, 74]],
      [[at(20), 40 * MINUTE, 74, 60]],
    ]);
  });
});

describe("more stretches than a session keeps", () => {
  /** The supply switching at every reading, each stretch a minute longer than the one before. */
  function switching(count: number) {
    const timeline: Timed[] = [];
    let minute = 0;
    for (let i = 0; i < count; i++) {
      const read = i % 2 === 0 ? on(90 - i) : plugged(90 - i);
      timeline.push([minute, read], [minute + i + 1, { ...read, level: 89 - i }]);
      minute += i + 2;
    }
    return { timeline, end: minute };
  }

  it("keeps the longest as they are and joins the others, saying how many", () => {
    const { timeline, end } = switching(12);
    const all = stretchesOf(switching(MAX_STRETCHES).timeline, switching(MAX_STRETCHES).end);
    expect(all).toHaveLength(MAX_STRETCHES);
    expect(all.some((s) => s.joined)).toBe(false);

    const kept = stretchesOf(timeline, end);
    expect(kept).toHaveLength(MAX_STRETCHES);
    const [short, ...long] = kept;
    expect(short).toEqual({
      supply: "battery",
      start: at(0),
      ms: 15 * MINUTE,
      activeMs: 15 * MINUTE,
      joined: 5,
      times: { battery: 9 * MINUTE, external: 6 * MINUTE },
    });
    expect(long.map((s) => s.ms / MINUTE)).toEqual([6, 7, 8, 9, 10, 11, 12]);
    for (const s of long) expect(s).toHaveProperty("from");
    expect(sum(kept, (s) => s.ms)).toBe(78 * MINUTE);
  });

  /** Ten hours of readings a few minutes apart, of any supply and level. */
  function anySupply(seed: number): Timed[] {
    const r = rng(seed);
    const timeline: Timed[] = [];
    for (let minute = 0; minute <= 600; minute += 1 + Math.floor(r() * 12)) {
      const supply = (["battery", "external", "ups", "unknown"] as const)[Math.floor(r() * 4)];
      timeline.push([minute, { supply, level: Math.floor(r() * 101) }]);
    }
    return timeline;
  }

  it("stays within the most a session keeps, whatever comes", () => {
    for (const seed of SEEDS) {
      const session = played(anySupply(seed), 601);
      const stretches = session.stretches ?? [];
      const starts = stretches.map((s) => s.start);
      expect(stretches.length).toBeLessThanOrEqual(MAX_STRETCHES);
      expect(starts).toEqual([...starts].sort((a, b) => a - b));
      expect(sum(stretches, (s) => s.ms)).toBeLessThanOrEqual(session.end - session.start);
      expect(stretches.every((s) => s.activeMs <= s.ms)).toBe(true);
    }
  });
});

describe("the stretches beside the session's battery", () => {
  /** Readings of a level under the battery or external power, a few minutes apart. */
  function readings(seed: number): Timed[] {
    const r = rng(seed);
    const timeline: Timed[] = [];
    for (let minute = 0; minute <= 60; minute += 1 + Math.floor(r() * 9)) {
      const level = Math.floor(30 + r() * 60);
      timeline.push([minute, r() < 0.7 ? on(level) : plugged(level)]);
    }
    return timeline;
  }

  /** The readings as their battery samples, with or without the power signal beside each. */
  function sampled(timeline: readonly Timed[], withPower: boolean) {
    const ev = events().start(1, 0).add(1, 0, active);
    for (const [minute, read] of timeline) {
      const { level = 0, supply } = read;
      ev.add(1, minute, { kind: "battery", level, charging: supply !== "battery" });
      if (withPower) ev.add(1, minute, { kind: "power", ...read });
    }
    return buildSessions(ev.stop(1, 61).list(), T0 + 6 * HOUR).sessions[0];
  }

  /** What a battery reading counts as used off power. */
  function usedOffPower(battery: BatteryReading | undefined): number {
    if (battery?.used !== undefined) return battery.used;
    return battery?.state === "discharge" ? battery.from - battery.to : 0;
  }

  const drop = (s: PowerStretch) => (s.from ?? 0) - (s.to ?? 0);

  it("add up to what the battery reading counts as used off power", () => {
    for (const seed of SEEDS) {
      const { battery, stretches = [] } = sampled(readings(seed), true);
      const drained = stretches.filter((s) => s.supply === "battery");
      expect(sum(drained, drop)).toBe(usedOffPower(battery));
      if (battery?.usedMs !== undefined)
        expect(sum(drained, (s) => s.activeMs)).toBe(battery.usedMs);
    }
  });

  it("change nothing else of the session", () => {
    for (const seed of SEEDS) {
      const timeline = readings(seed);
      const { stretches, lastSeq, ...now } = sampled(timeline, true);
      const { lastSeq: _before, ...before } = sampled(timeline, false);
      expect(stretches).toBeDefined();
      expect(lastSeq).toBeGreaterThan(_before);
      expect(JSON.stringify(now)).toBe(JSON.stringify(before));
    }
  });
});
