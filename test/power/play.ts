// An engine a test drives by hand, with a power source it sets and switches.
import {
  type BatterySource,
  type CaptureSink,
  type CaptureSource,
  createEngine,
} from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import type { PowerMeasure, PowerReading, PowerSource } from "../../src/power/power";
import type { RawEvent } from "../../src/sessions/events";
import { flush, manualTime, T0 } from "../helpers";

/** A reading with nothing but the supply; the rest says why not. */
export const reading = (supply: PowerReading["supply"], more: Partial<PowerReading> = {}) =>
  ({
    supply,
    charge: "unknown",
    level: "unsupported",
    energy: "unsupported",
    power: "unsupported",
    ...more,
  }) satisfies PowerReading;

export const onBattery = (level: number, more: Partial<PowerReading> = {}) =>
  reading("battery", { charge: "discharging", level, ...more });

export const plugged = (level: number, more: Partial<PowerReading> = {}) =>
  reading("external", { charge: "charging", level, ...more });

export const measured = (value: number, scope: PowerMeasure["scope"]): PowerMeasure => ({
  value,
  scope,
  estimated: false,
});

/** A source that answers what the test last set, and tells of a change when asked to. */
export function settablePower(first: PowerReading, tells = true) {
  let now = first;
  let reads = 0;
  const listeners = new Set<() => void>();
  const source: PowerSource = {
    current() {
      reads++;
      return now;
    },
    ...(tells && {
      onChange(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    }),
  };
  return {
    source,
    set: (next: PowerReading) => {
      now = next;
    },
    tell: (next: PowerReading) => {
      now = next;
      for (const listener of [...listeners]) listener();
    },
    get reads() {
      return reads;
    },
    get listeners() {
      return listeners.size;
    },
  };
}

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

/** An engine with one game to start and stop, minutes to pass and sleeps to take. */
export async function play(ports: { power?: PowerSource; battery?: BatterySource }, appId = 1) {
  const time = manualTime(T0);
  const src = manualSource();
  const kv = memoryKeyValue();
  const engine = createEngine({
    kv,
    storage: "memory",
    clock: time.clock,
    scheduler: time.scheduler,
    source: src.source,
    ...ports,
  });
  await engine.start();
  const emit = async (...args: Parameters<CaptureSink>) => {
    src.emit(...args);
    await flush();
  };
  return {
    engine,
    time,
    kv,
    emit,
    async start() {
      src.emit({ kind: "app.start", appId });
      await emit({ kind: "idle", state: "active" });
    },
    async minutes(count: number) {
      time.advance(count * 60_000);
      await flush();
    },
    async sleep(minutes: number) {
      await emit({ kind: "suspend" });
      time.jumpWall(minutes * 60_000);
      await emit({ kind: "resume" });
    },
    stop: () => emit({ kind: "app.stop", appId }),
    raw: () => kv.dump().raw as RawEvent[],
    sessions: () => engine.detail(appId, "today").sessions,
  };
}
