import { describe, expect, it } from "vitest";
import type { PowerReading, PowerSample } from "../../src/power/power";
import type { CaptureSignal } from "../../src/sessions/events";
import { buildSessions, type Session } from "../../src/sessions/sessions";
import { HOUR, MINUTE } from "../../src/shared/time";
import {
  compareEnergy,
  energyByDevice,
  RUNTIME_MIN_MS,
  sessionEnergy,
} from "../../src/stats/energy";
import { BATTERY_MIN_MS, batteryPerHour, batteryUse } from "../../src/stats/habits";
import { events, rng, SEEDS, T0 } from "../helpers";
import { measured, onBattery, play, reading, settablePower } from "../power/play";

const HERE = "e".repeat(32);
const POCKET = "a".repeat(32);
const TOWER = "c".repeat(32);

type Read = PowerSample & { readonly changed?: true };
type Timed = readonly [minute: number, read: Read | "suspend" | "resume"];

const on = (level: number, more: Partial<Read> = {}): Read => ({
  supply: "battery",
  level,
  ...more,
});
const plugged = (level: number): Read => ({ supply: "external", level });
const stored = (value: number) => ({ energy: { value, scope: "battery" } }) as const;
const drew = (value: number, scope: "system" | "processor" = "system") =>
  ({ power: { value, scope } }) as const;

/** The signals of a reading as the engine writes them: the battery's sample, then the reading. */
function signals(read: Timed[1]): CaptureSignal[] {
  if (typeof read === "string") return [{ kind: read }];
  const power: CaptureSignal = { kind: "power", ...read };
  if (read.level === undefined || read.changed) return [power];
  return [{ kind: "battery", level: read.level, charging: read.supply !== "battery" }, power];
}

/** One game from minute 0 to `end`, with the readings and the sleeps between. */
function played(timeline: readonly Timed[], end = 60) {
  const ev = events().start(1, 0).add(1, 0, { kind: "idle", state: "active" });
  for (const [minute, read] of timeline) for (const s of signals(read)) ev.add(1, minute, s);
  return buildSessions(ev.stop(1, end).list(), T0 + 6 * HOUR).sessions[0];
}

const figuresOf = (timeline: readonly Timed[], end?: number) => {
  const figures = sessionEnergy(played(timeline, end));
  if (!figures) throw new Error("no stretches");
  return figures;
};

describe("a session's energy", () => {
  it("is not told of a session no power source was read in", () => {
    const ev = events().start(1, 0).add(1, 1, { kind: "battery", level: 80, charging: false });
    const [session] = buildSessions(ev.stop(1, 60).list(), T0 + 6 * HOUR).sessions;
    expect(sessionEnergy(session)).toBeNull();
  });

  it("says only the supply and the time where there is no battery", () => {
    const figures = figuresOf([
      [0, { supply: "external" }],
      [60, { supply: "external" }],
    ]);
    expect(figures).toEqual({
      supplies: [{ supply: "external", ms: HOUR }],
      coveredMs: HOUR,
      sessionMs: HOUR,
      drain: null,
      energy: [],
      power: [],
    });
  });

  it("tells the battery's percent as a percent, never as energy", () => {
    const figures = figuresOf([
      [0, on(90)],
      [60, on(72)],
    ]);
    expect(figures.drain).toEqual({ percent: 18, activeMs: HOUR, stretches: 1 });
    expect(figures.energy).toEqual([]);
    expect(figures.power).toEqual([]);
  });

  it("tells the energy and the mean power only of what was read", () => {
    const figures = figuresOf([
      [0, on(90, { ...stored(40), ...drew(9) })],
      [30, on(81, { ...stored(36.2), ...drew(11) })],
      [60, on(72, { ...stored(32.5), ...drew(13) })],
    ]);
    expect(figures.energy).toEqual([
      { scope: "battery", wh: 7.5, ms: HOUR, watts: 7.5, estimated: false },
    ]);
    expect(figures.power).toEqual([{ scope: "system", watts: 11, ms: HOUR, estimated: false }]);
  });

  it("counts the battery only while it fed the device, the charger pulled and put back", () => {
    const figures = figuresOf(
      [
        [0, plugged(60)],
        [10, plugged(66)],
        [15, { ...on(67), changed: true }],
        [20, on(65)],
        [40, on(57)],
        [45, { ...plugged(56), changed: true }],
        [60, plugged(64)],
      ],
      60,
    );
    expect(figures.supplies).toEqual([
      { supply: "external", ms: 30 * MINUTE },
      { supply: "battery", ms: 30 * MINUTE },
    ]);
    expect(figures.drain).toEqual({ percent: 11, activeMs: 30 * MINUTE, stretches: 1 });
    expect(figures.coveredMs).toBe(figures.sessionMs);
  });

  it("leaves a sleep out of the battery's time and names it among the supplies", () => {
    const figures = sessionEnergy(
      played([
        [0, on(80)],
        [20, on(74)],
        [25, "suspend"],
        [50, "resume"],
        [50, on(72)],
        [60, on(69)],
      ]),
    );
    expect(figures?.supplies).toEqual([
      { supply: "battery", ms: 30 * MINUTE },
      { supply: "asleep", ms: 25 * MINUTE },
    ]);
    expect(figures?.drain).toEqual({ percent: 9, activeMs: 30 * MINUTE, stretches: 2 });
    expect(figures?.coveredMs).toBe(55 * MINUTE);
    expect(figures?.sessionMs).toBe(HOUR);
  });

  it("tells no drain of a stretch whose level went missing", () => {
    const figures = figuresOf([
      [0, on(80)],
      [30, { supply: "battery" }],
      [60, on(70)],
    ]);
    expect(figures.supplies).toEqual([{ supply: "battery", ms: HOUR }]);
    expect(figures.drain).toBeNull();
  });

  it("tells a measure only over the stretches that had it when what is read changes", () => {
    const figures = figuresOf([
      [0, on(90, drew(10))],
      [20, on(86, drew(12))],
      [30, { ...plugged(85), changed: true }],
      [60, plugged(95)],
    ]);
    expect(figures.power).toEqual([
      { scope: "system", watts: 11, ms: 30 * MINUTE, estimated: false },
    ]);
    const mixed = figuresOf([
      [0, on(90, drew(10))],
      [30, on(84, drew(30, "processor"))],
      [60, on(78, drew(12))],
    ]);
    expect(mixed.power).toEqual([]);
    expect(mixed.drain?.percent).toBe(12);
  });

  it("gives no negative time or use when the wall clock goes back", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, { kind: "idle", state: "active" })
      .add(1, 0, { kind: "power", ...on(80, stored(30)) })
      .add(1, 20, { kind: "power", ...on(75, stored(28)) })
      .add(1, -100, { kind: "power", ...on(71, stored(26.5)) }, 40)
      .add(1, -80, { kind: "power", ...on(66, stored(24.5)) }, 60)
      .stop(1, -80, 1, 60);
    const figures = sessionEnergy(buildSessions(ev.list(), T0 + 6 * HOUR).sessions[0]);
    expect(figures?.drain).toEqual({ percent: 14, activeMs: HOUR, stretches: 1 });
    expect(figures?.energy).toEqual([
      { scope: "battery", wh: 5.5, ms: HOUR, watts: 5.5, estimated: false },
    ]);
  });

  it("tells no measure of a stretch of one reading: it stands on no time", () => {
    const figures = figuresOf([[30, { supply: "external", ...drew(40, "processor") }]]);
    expect(figures.supplies).toEqual([{ supply: "external", ms: 0 }]);
    expect(figures.power).toEqual([]);
  });

  it("gives each supply its own time when short stretches were joined", () => {
    const session = played(
      Array.from({ length: 26 }, (_, n) => [
        n * 2,
        { ...(n % 2 ? plugged(80) : on(80)), changed: true },
      ]),
    );
    expect(session.stretches?.some((s) => s.joined)).toBe(true);
    expect(sessionEnergy(session)?.supplies).toEqual([
      { supply: "battery", ms: 26 * MINUTE },
      { supply: "external", ms: 24 * MINUTE },
    ]);
  });

  it("marks a figure that stands on an estimate", () => {
    const guessed = (value: number): Read => ({
      supply: "external",
      power: { value, scope: "processor", estimated: true },
    });
    const figures = figuresOf([
      [0, guessed(40)],
      [60, guessed(50)],
    ]);
    expect(figures.power).toEqual([{ scope: "processor", watts: 45, ms: HOUR, estimated: true }]);
  });
});

/** Sessions of one game, each from its readings five minutes apart, as the engine keeps them. */
async function recorded(sessions: readonly (readonly PowerReading[])[], device?: string) {
  const power = settablePower(sessions[0][0]);
  const game = await play({ power: power.source });
  for (const readings of sessions) {
    power.set(readings[0]);
    await game.start();
    for (const next of readings.slice(1)) {
      power.set(next);
      await game.minutes(5);
    }
    await game.stop();
    await game.minutes(30);
  }
  const kept = game.sessions();
  await game.engine.dispose();
  return kept.map((s): Session => (device ? { ...s, device } : s));
}

/** Readings whose level falls two percent at each, `falls` times. */
const falling = (from: number, falls: number, each: (level: number, n: number) => PowerReading) =>
  Array.from({ length: falls + 1 }, (_, n) => each(from - 2 * n, n));

describe("a device's energy", () => {
  it("starts from the half hour the drain per hour already asks", () => {
    expect(RUNTIME_MIN_MS).toBe(BATTERY_MIN_MS);
    expect(RUNTIME_MIN_MS).toBe(30 * MINUTE);
  });

  it("tells the drain per hour and a runtime range from play on the battery", async () => {
    const sessions = await recorded([falling(80, 8, (level) => onBattery(level))]);
    const [here] = energyByDevice(sessions, HERE);
    expect(here).toMatchObject({
      device: HERE,
      sessions: 1,
      drain: { percent: 16, activeMs: 40 * MINUTE, stretches: 1 },
      perHour: 24,
    });
    expect(here.perHour).toBe(batteryPerHour(sessions, 0).get(1));
    expect(here.runtime).toEqual({
      fromMs: Math.round((100 * 40 * MINUTE) / 17),
      toMs: Math.round((100 * 40 * MINUTE) / 15),
    });
  });

  it("tells neither under half an hour, or when the level fell too little", async () => {
    const short = await recorded([falling(80, 5, (level) => onBattery(level))]);
    expect(energyByDevice(short, HERE)[0]).toMatchObject({
      drain: { percent: 10, activeMs: 25 * MINUTE },
      perHour: null,
      runtime: null,
    });
    const flat = await recorded([falling(80, 8, (_, n) => onBattery(n < 8 ? 80 : 79))]);
    expect(energyByDevice(flat, HERE)[0]).toMatchObject({ perHour: 1.5, runtime: null });
  });

  it("narrows the range as the stretches get longer", async () => {
    const one = await recorded([falling(90, 16, (level) => onBattery(level))]);
    const two = await recorded([
      falling(90, 8, (level) => onBattery(level)),
      falling(74, 8, (level) => onBattery(level)),
    ]);
    const width = (sessions: Session[]) => {
      const range = energyByDevice(sessions, HERE)[0].runtime;
      return range ? range.toMs - range.fromMs : Number.NaN;
    };
    expect(width(one)).toBeGreaterThan(0);
    expect(width(one)).toBeLessThan(width(two));
  });

  it("leaves a session with idle time out of the rates, not out of the drain", () => {
    const session = played([
      [0, on(80)],
      [60, on(60)],
    ]);
    const idle = { ...session, idleMs: 10 * MINUTE };
    expect(energyByDevice([session], HERE)[0]).toMatchObject({ perHour: 20 });
    expect(energyByDevice([idle], HERE)[0]).toMatchObject({
      drain: { percent: 20 },
      perHour: null,
      runtime: null,
    });
  });

  it("tells no rate from a level that fell and came back on the battery", async () => {
    const levels = (list: readonly number[]) => list.map((level) => onBattery(level));
    const steady = falling(80, 8, (level) => onBattery(level));
    const jumped = levels([80, 20, 78, 76, 74, 72, 70, 68, 66]);
    const missed = levels([80, 78, 0, 74, 72, 70, 68, 66, 64]);
    const wavering = levels([
      80, 79, 80, 78, 79, 77, 78, 76, 77, 75, 76, 74, 75, 73, 74, 72, 73, 71,
    ]);
    for (const wrong of [jumped, missed, wavering]) {
      const [alone] = energyByDevice(await recorded([wrong]), HERE);
      expect(alone).toMatchObject({ perHour: null, runtime: null });
      const [both] = energyByDevice(await recorded([wrong, steady]), HERE);
      const [sound] = energyByDevice(await recorded([steady]), HERE);
      expect(both.runtime).toEqual(sound.runtime);
      expect(both.perHour).toBe(24);
    }
  });

  it("keeps each device's percent its own", async () => {
    const here = await recorded([falling(80, 8, (level) => onBattery(level))]);
    const there = await recorded([falling(60, 8, (level) => onBattery(level - 8))], POCKET);
    const devices = energyByDevice([...here, ...there], HERE);
    expect(devices.map((d) => [d.device, d.sessions, d.drain?.percent])).toEqual([
      [HERE, 1, 16],
      [POCKET, 1, 16],
    ]);
    expect(devices[0]).toEqual(energyByDevice(here, HERE)[0]);
  });

  it("leaves the battery figures of before as they were", async () => {
    for (const seed of SEEDS.slice(0, 8)) {
      const r = rng(seed);
      const levels = falling(95, 9, (level) => onBattery(level - Math.floor(r() * 2)));
      const sessions = await recorded([levels, levels.slice(0, 7)]);
      const bare = sessions.map(({ stretches: _gone, ...s }) => s);
      expect(sessions.every((s) => s.stretches)).toBe(true);
      expect(batteryUse(sessions)).toEqual(batteryUse(bare));
      expect([...batteryPerHour(sessions, 0)]).toEqual([...batteryPerHour(bare, 0)]);
    }
  });
});

describe("three devices", () => {
  /** A handheld that reads its level alone. */
  const pocket = () => recorded([falling(88, 8, (level) => onBattery(level))], POCKET);
  /** A handheld that reads its battery's energy too. */
  const handheld = () =>
    recorded([
      falling(70, 8, (level, n) => onBattery(level, { energy: measured(34 - 0.5 * n, "battery") })),
    ]);
  /** A desktop with no battery, which reads its processor's power alone. */
  const tower = () =>
    recorded(
      [
        Array.from({ length: 9 }, (_, n) =>
          reading("external", { power: measured(n % 2 ? 70 : 60, "processor") }),
        ),
      ],
      TOWER,
    );

  it("each tell what they read, and nothing of what they do not", async () => {
    const sessions = [...(await handheld()), ...(await pocket()), ...(await tower())];
    const [here, small, big] = energyByDevice(sessions, HERE);
    expect(small).toMatchObject({
      device: POCKET,
      supplies: [{ supply: "battery", ms: 40 * MINUTE }],
      drain: { percent: 16, activeMs: 40 * MINUTE, stretches: 1 },
      energy: [],
      power: [],
      perHour: 24,
    });
    expect(small.runtime).not.toBeNull();
    expect(here).toMatchObject({
      device: HERE,
      drain: { percent: 16 },
      energy: [{ scope: "battery", wh: 4, ms: 40 * MINUTE, watts: 6, estimated: false }],
      power: [],
      perHour: 24,
    });
    expect(big).toEqual({
      device: TOWER,
      sessions: 1,
      supplies: [{ supply: "external", ms: 40 * MINUTE }],
      coveredMs: 40 * MINUTE,
      sessionMs: 40 * MINUTE,
      drain: null,
      energy: [],
      power: [{ scope: "processor", watts: 64, ms: 40 * MINUTE, estimated: false }],
      perHour: null,
      runtime: null,
    });
  });

  it("compare only where both measured the same part, and say why not", async () => {
    const [here] = energyByDevice(await handheld(), HERE);
    const [small] = energyByDevice(await pocket(), HERE);
    const [big] = energyByDevice(await tower(), HERE);
    const [unread] = energyByDevice([played([]) as Session], HERE);
    expect(compareEnergy(here, small)).toEqual({ comparable: false, why: "percent-only" });
    expect(compareEnergy(small, big)).toEqual({ comparable: false, why: "percent-only" });
    expect(compareEnergy(here, big)).toEqual({ comparable: false, why: "other-scope" });
    expect(compareEnergy(big, unread)).toEqual({ comparable: false, why: "no-reading" });
    expect(compareEnergy(unread, small)).toEqual({ comparable: false, why: "no-reading" });
    expect(compareEnergy(small, small)).toEqual({ comparable: false, why: "percent-only" });
  });

  it("compare in watts two that measured the same part", async () => {
    const [here] = energyByDevice(await handheld(), HERE);
    const other = await recorded([
      falling(50, 8, (level, n) => onBattery(level, { energy: measured(20 - n, "battery") })),
    ]);
    const [hungry] = energyByDevice(other, POCKET);
    expect(compareEnergy(here, hungry)).toEqual({
      comparable: true,
      scope: "battery",
      from: "energy",
      watts: [6, 12],
      estimated: false,
    });
    const [big] = energyByDevice(await tower(), HERE);
    expect(compareEnergy(big, big)).toEqual({
      comparable: true,
      scope: "processor",
      from: "power",
      watts: [64, 64],
      estimated: false,
    });
  });

  it("never compare what one measured with what the other estimated", () => {
    const drawing = (watts: number, estimated?: true) => {
      const read: Read = {
        supply: "external",
        power: { value: watts, scope: "system", estimated },
      };
      return figuresOf([
        [0, read],
        [60, read],
      ]);
    };
    const [sure, guess] = [drawing(12), drawing(24, true)];
    expect(compareEnergy(sure, guess)).toEqual({ comparable: false, why: "estimate" });
    expect(compareEnergy(guess, sure)).toEqual({ comparable: false, why: "estimate" });
    expect(compareEnergy(guess, guess)).toMatchObject({ comparable: true, estimated: true });
    const used = (watts: number) =>
      ({ scope: "battery", wh: watts, ms: HOUR, watts, estimated: false }) as const;
    const both = { ...guess, energy: [used(9)] };
    expect(compareEnergy(both, { ...sure, energy: [used(7)] })).toMatchObject({
      comparable: true,
      scope: "battery",
      watts: [9, 7],
    });
  });
});
