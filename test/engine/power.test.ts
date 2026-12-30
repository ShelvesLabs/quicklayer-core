import { describe, expect, it } from "vitest";
import { powerFromBattery } from "../../src/power/power";
import type { RawEvent } from "../../src/sessions/events";
import { MINUTE } from "../../src/shared/time";
import { rng, SEEDS } from "../helpers";
import { measured, onBattery, play, plugged, reading, settablePower } from "../power/play";

const kinds = (raw: readonly RawEvent[]) => raw.map((e) => e.kind);
const powerOf = (raw: readonly RawEvent[]) => raw.filter((e) => e.kind === "power");
const samplesOf = (raw: readonly RawEvent[]) =>
  raw
    .filter((e) => e.kind === "battery")
    .map(({ at, level, charging }) => ({ at, level, charging }));

describe("the engine with a power source", () => {
  it("reads it at the start, a checkpoint, a resume and the end only", async () => {
    const power = settablePower(onBattery(80), false);
    const game = await play({ power: power.source });
    await game.start();
    await game.minutes(6);
    await game.sleep(20);
    await game.minutes(6);
    await game.stop();
    expect(kinds(game.raw())).toEqual([
      "app.start",
      "battery",
      "power",
      "idle",
      "checkpoint",
      "battery",
      "power",
      "suspend",
      "resume",
      "battery",
      "power",
      "checkpoint",
      "battery",
      "power",
      "battery",
      "power",
      "app.stop",
    ]);
    expect(power.reads).toBe(5);
    expect(game.time.wakeups).toBe(2);
    await game.engine.dispose();
  });

  it("reads the power in place of the battery when it has both", async () => {
    let asked = 0;
    const battery = {
      current() {
        asked++;
        return { state: "discharging", level: 50 };
      },
    };
    const game = await play({ power: settablePower(plugged(90)).source, battery });
    await game.start();
    await game.minutes(6);
    await game.stop();
    expect(asked).toBe(0);
    expect(samplesOf(game.raw()).map(({ level, charging }) => [level, charging])).toEqual([
      [90, true],
      [90, true],
      [90, true],
    ]);
    expect(game.sessions()[0].battery).toEqual({ state: "charge", from: 90, to: 90 });
    await game.engine.dispose();
  });

  it("keeps a reading with no value as the supply alone", async () => {
    const game = await play({ power: settablePower(reading("external")).source });
    await game.start();
    await game.minutes(6);
    await game.stop();
    expect(powerOf(game.raw())).toHaveLength(3);
    for (const event of powerOf(game.raw())) expect(event).toMatchObject({ supply: "external" });
    expect(samplesOf(game.raw())).toEqual([]);
    expect(game.sessions()[0].battery).toBeUndefined();
    await game.engine.dispose();
  });

  it("takes no battery sample from a level under an unknown supply", async () => {
    const game = await play({ power: settablePower(reading("unknown", { level: 80 })).source });
    await game.start();
    await game.minutes(6);
    await game.stop();
    expect(powerOf(game.raw())).toHaveLength(3);
    expect(samplesOf(game.raw())).toEqual([]);
    expect(game.sessions()[0].battery).toBeUndefined();
    await game.engine.dispose();
  });

  it("gives a session the battery the battery source gives it", async () => {
    for (const seed of SEEDS.slice(0, 12)) {
      const playedAs = async (as: "battery" | "power") => {
        const r = rng(seed);
        const answers = Array.from({ length: 8 }, () => ({
          state: ["discharging", "charging", "external"][Math.floor(r() * 3)],
          level: Math.floor(30 + r() * 60),
        }));
        let reads = 0;
        const battery = { current: () => answers[Math.min(reads++, answers.length - 1)] };
        const game = await play(
          as === "battery" ? { battery } : { power: powerFromBattery(battery) },
        );
        await game.start();
        await game.minutes(27);
        await game.stop();
        const [session] = game.sessions();
        await game.engine.dispose();
        return { session, samples: samplesOf(game.raw()) };
      };
      const [before, now] = [await playedAs("battery"), await playedAs("power")];
      expect(before.session.battery).toBeDefined();
      expect(now.samples).toEqual(before.samples);
      expect(now.session.battery).toEqual(before.session.battery);
      expect(now.session.activeMs).toBe(before.session.activeMs);
    }
  });
});

describe("a change of supply the source tells of", () => {
  it("is kept at its moment, marked, and written with the next signal", async () => {
    const power = settablePower(onBattery(80));
    const game = await play({ power: power.source });
    await game.start();
    await game.minutes(2);
    const written = game.raw().length;
    power.tell(plugged(78));
    await game.minutes(0);
    expect(game.raw()).toHaveLength(written);
    await game.minutes(4);
    const changes = powerOf(game.raw()).filter((e) => "changed" in e);
    expect(changes).toEqual([
      expect.objectContaining({ supply: "external", level: 78, changed: true }),
    ]);
    expect(changes[0].at - game.raw()[0].at).toBe(2 * MINUTE);
    expect(game.time.wakeups).toBe(1);
    await game.stop();
    await game.engine.dispose();
  });

  it("is not kept while the supply is the same, or with no game on", async () => {
    const power = settablePower(onBattery(80));
    const game = await play({ power: power.source });
    power.tell(plugged(80));
    await game.minutes(1);
    expect(game.raw()).toEqual([]);
    await game.start();
    power.tell(plugged(81));
    power.tell(plugged(82));
    await game.minutes(1);
    await game.stop();
    expect(powerOf(game.raw()).filter((e) => "changed" in e)).toEqual([]);
    await game.engine.dispose();
  });

  it("is listened to only while the capture is on", async () => {
    const power = settablePower(onBattery(80));
    const game = await play({ power: power.source });
    expect(power.listeners).toBe(1);
    await game.engine.setPaused(true);
    expect(power.listeners).toBe(0);
    await game.engine.setPaused(false);
    expect(power.listeners).toBe(1);
    await game.engine.dispose();
    expect(power.listeners).toBe(0);
  });
});

describe("the stretches the engine keeps", () => {
  it("follow the power source through a change it tells of and a sleep", async () => {
    const power = settablePower(onBattery(80));
    const game = await play({ power: power.source });
    await game.start();
    await game.minutes(5);
    await game.minutes(2);
    power.tell(plugged(77));
    await game.minutes(3);
    await game.minutes(1);
    await game.sleep(20);
    power.set(plugged(90));
    await game.minutes(6);
    await game.stop();
    const [session] = game.sessions();
    const start = session.start;
    expect(session.stretches).toEqual([
      { supply: "battery", start, ms: 7 * MINUTE, activeMs: 7 * MINUTE, from: 80, to: 77 },
      {
        supply: "external",
        start: start + 7 * MINUTE,
        ms: 3 * MINUTE,
        activeMs: 3 * MINUTE,
        from: 77,
        to: 77,
      },
      { supply: "asleep", start: start + 11 * MINUTE, ms: 20 * MINUTE, activeMs: 0 },
      {
        supply: "external",
        start: start + 31 * MINUTE,
        ms: 6 * MINUTE,
        activeMs: 6 * MINUTE,
        from: 77,
        to: 90,
      },
    ]);
    await game.engine.dispose();
  });

  it("are stored with the session once its signals go", async () => {
    const power = settablePower(onBattery(64, { energy: measured(31.2, "battery") }));
    const game = await play({ power: power.source });
    await game.start();
    power.set(onBattery(61, { energy: measured(29.7, "battery") }));
    await game.minutes(6);
    await game.stop();
    const [session] = game.sessions();
    expect(session.stretches).toEqual([
      {
        supply: "battery",
        start: session.start,
        ms: 6 * MINUTE,
        activeMs: 6 * MINUTE,
        from: 64,
        to: 61,
        energy: { value: 1.5, scope: "battery" },
      },
    ]);
    await game.minutes(7 * 60);
    await game.start();
    await game.stop();
    const { sessions, raw } = game.kv.dump() as { sessions: unknown[]; raw: RawEvent[] };
    expect(sessions).toEqual([session]);
    expect(powerOf(raw).filter((event) => event.at <= session.end)).toEqual([]);
    await game.engine.dispose();
  });

  it("are none with a battery source alone", async () => {
    const game = await play({ battery: { current: () => ({ state: "discharging", level: 60 }) } });
    await game.start();
    await game.minutes(6);
    await game.stop();
    const [session] = game.sessions();
    expect(session.battery).toEqual({ state: "discharge", from: 60, to: 60 });
    expect(session).not.toHaveProperty("stretches");
    expect(JSON.stringify(game.kv.dump())).not.toContain("stretches");
    await game.engine.dispose();
  });
});
