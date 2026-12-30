import { describe, expect, it } from "vitest";
import { type PowerReading, powerFromBattery, powerSample } from "../../src/power/power";
import { type CaptureSignal, isCaptureSignal } from "../../src/sessions/events";
import { buildSessions } from "../../src/sessions/sessions";
import { HOUR } from "../../src/shared/time";
import { events, T0 } from "../helpers";
import { measured, onBattery, reading } from "./play";

describe("what the history keeps of a reading", () => {
  it("keeps the supply and the values, and no reason", () => {
    const whole = onBattery(71, {
      energy: measured(31.4, "battery"),
      power: { value: 11.2, scope: "system", estimated: true },
    });
    expect(powerSample(whole)).toEqual({
      supply: "battery",
      level: 71,
      energy: { value: 31.4, scope: "battery" },
      power: { value: 11.2, scope: "system", estimated: true },
    });
    expect(powerSample(reading("external"))).toEqual({ supply: "external" });
  });

  it("never makes a zero of a missing value", () => {
    const none = powerSample(reading("unknown", { level: "unavailable", energy: "unknown" }));
    expect(none).toEqual({ supply: "unknown" });
    expect(Object.values(none)).not.toContain(0);
  });

  it("leaves out a value that does not check", () => {
    const odd = {
      supply: "solar",
      charge: "steady",
      level: 140,
      energy: { value: -3, scope: "battery", estimated: false },
      power: { value: 9, scope: "fan", estimated: false },
    } as unknown as PowerReading;
    expect(powerSample(odd)).toEqual({ supply: "unknown" });
    expect(powerSample(onBattery(Number.NaN))).toEqual({ supply: "battery" });
  });
});

describe("a battery source as a power source", () => {
  const through = (answer: { state: string; level?: number } | null) =>
    powerFromBattery({ current: () => answer }).current();

  it("says the supply, the charge and the level", () => {
    expect(through({ state: "discharging", level: 64 })).toMatchObject({
      supply: "battery",
      charge: "discharging",
      level: 64,
    });
    expect(through({ state: "charging", level: 64 })).toMatchObject({
      supply: "external",
      charge: "charging",
    });
    expect(through({ state: "external", level: 100 })).toMatchObject({
      supply: "external",
      charge: "steady",
      level: 100,
    });
  });

  it("reads no energy and no power, and no battery without a level", () => {
    const desktop = through({ state: "external" });
    expect(desktop).toEqual({
      supply: "external",
      charge: "unsupported",
      level: "unsupported",
      energy: "unsupported",
      power: "unsupported",
    });
  });

  it("has no reading now when the battery gives none", () => {
    expect(through(null)).toMatchObject({ supply: "unknown", level: "unavailable" });
    expect(through({ state: "full", level: 100 })).toMatchObject({ supply: "unknown" });
    expect(powerFromBattery({ current: () => null }).onChange).toBeUndefined();
  });
});

describe("the power signal", () => {
  it("is accepted well formed and refused with a bad value", () => {
    const good = [
      { kind: "power", supply: "battery", level: 0 },
      { kind: "power", supply: "ups" },
      { kind: "power", supply: "external", changed: true },
      { kind: "power", supply: "unknown", power: { value: 35, scope: "processor" } },
      { kind: "power", supply: "battery", energy: { value: 0, scope: "battery", estimated: true } },
    ];
    for (const signal of good) expect(isCaptureSignal(signal)).toBe(true);
    const bad = [
      { kind: "power" },
      { kind: "power", supply: "wall" },
      { kind: "power", supply: "battery", level: 101 },
      { kind: "power", supply: "battery", level: "unsupported" },
      { kind: "power", supply: "battery", changed: false },
      { kind: "power", supply: "battery", energy: { value: 3 } },
      { kind: "power", supply: "battery", power: { value: -1, scope: "system" } },
      { kind: "power", supply: "battery", power: { value: 1, scope: "system", estimated: false } },
    ];
    for (const signal of bad) expect(isCaptureSignal(signal)).toBe(false);
  });
});

describe("a session's battery beside the power signal", () => {
  it("comes from the battery signal alone", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 1, { kind: "power", supply: "battery", level: 80 })
      .add(1, 59, { kind: "power", supply: "battery", level: 20 });
    expect(buildSessions(ev.stop(1, 60).list(), T0 + 6 * HOUR).sessions[0].battery).toBeUndefined();
  });

  it("is the same with the power signal between its samples", () => {
    const sample = (level: number): CaptureSignal => ({ kind: "battery", level, charging: false });
    const power = (level: number) => ({ kind: "power", supply: "battery", level }) as const;
    const alone = events().start(1, 0).add(1, 1, sample(80)).add(1, 59, sample(64));
    const beside = events()
      .start(1, 0)
      .add(1, 1, sample(80))
      .add(1, 1, power(80))
      .add(1, 30, { ...power(71), changed: true })
      .add(1, 59, sample(64))
      .add(1, 59, power(64));
    const battery = (ev: typeof alone) =>
      buildSessions(ev.stop(1, 60).list(), T0 + 6 * HOUR).sessions[0].battery;
    expect(battery(beside)).toEqual({ state: "discharge", from: 80, to: 64 });
    expect(battery(beside)).toEqual(battery(alone));
  });
});
