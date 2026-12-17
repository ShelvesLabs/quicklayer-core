import type { CaptureSignal, RawEvent } from "../sessions/events";
import { DAY, HOUR, MINUTE } from "../shared/time";
import { T0 } from "./time";

/** Builds raw events quickly: `ev(run, minutesFromT0, signal, monoMinutes?)`. Sequence follows call order. */
export function events() {
  const out: RawEvent[] = [];
  let seq = 1;
  const add = (run: number, min: number, signal: CaptureSignal, monoMin = min) => {
    out.push({
      ...signal,
      seq: seq++,
      run,
      at: T0 + min * MINUTE,
      mono: monoMin * MINUTE,
    } as RawEvent);
    return api;
  };
  const api = {
    add,
    start: (run: number, min: number, appId = 1, name?: string, snapshot?: boolean) =>
      add(run, min, {
        kind: "app.start",
        appId,
        ...(name ? { name } : {}),
        ...(snapshot ? { snapshot } : {}),
      }),
    stop: (run: number, min: number, appId = 1, monoMin = min) =>
      add(run, min, { kind: "app.stop", appId }, monoMin),
    list: () => out,
  };
  return api;
}

/** Seeded PRNG (mulberry32) for property-style tests. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const APPS = [1, 2, 3, 4];

/** Seeds of the property tests. */
export const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);

function pick<T>(r: () => number, list: readonly T[]): T {
  return list[Math.floor(r() * list.length)];
}

type Random = () => number;

/** Each kind below its share of the draw, in order; the rest are checkpoints. */
const SIGNALS: readonly (readonly [number, (r: Random) => CaptureSignal])[] = [
  [0.3, (r) => ({ kind: "app.start", appId: pick(r, APPS), name: undefined })],
  [0.55, (r) => ({ kind: "app.stop", appId: pick(r, APPS) })],
  [0.65, (r) => ({ kind: "idle", state: pick(r, ["active", "idle", "unknown"] as const) })],
  [0.72, (r) => ({ kind: "focus", state: pick(r, ["focused", "background", "unknown"] as const) })],
  [0.8, () => ({ kind: "suspend" })],
  [0.88, () => ({ kind: "resume" })],
];

const checkpoint = (): CaptureSignal => ({ kind: "checkpoint" });

function randomSignal(r: Random): CaptureSignal {
  const x = r();
  const make = SIGNALS.find(([below]) => x < below)?.[1] ?? checkpoint;
  return make(r);
}

/** A start as a stream carries it: no name. */
function streamSignal(r: Random): CaptureSignal {
  const raw = randomSignal(r);
  return raw.kind === "app.start" ? { kind: raw.kind, appId: raw.appId } : raw;
}

interface StreamClock {
  wall: number;
  mono: number;
  run: number;
}

/** Time moves on; now and then a new run starts, and with `jumps` the wall clock jumps. */
function advance(c: StreamClock, r: Random, jumps: boolean): void {
  const step = Math.floor(r() * 90 * MINUTE);
  c.wall += step;
  c.mono += step;
  if (r() < 0.05) {
    c.run++;
    c.mono = 0;
    c.wall += Math.floor(r() * 30 * MINUTE);
  }
  if (jumps && r() < 0.05) c.wall += Math.floor((r() - 0.5) * 6 * HOUR);
}

/** A generated run of events. */
export interface Stream {
  /** Oldest first. */
  readonly events: RawEvent[];
  /** A time after the last event. */
  readonly now: number;
  /** The number of the last run. */
  readonly lastRun: number;
}

/** A random stream over a few days and runs. `jumps` adds wall clock changes the monotonic clock does not follow. */
export function stream(seed: number, jumps: boolean, count = 120): Stream {
  const r = rng(seed);
  const events: RawEvent[] = [];
  const c: StreamClock = { wall: T0 - 10 * DAY, mono: 0, run: 1 };
  for (let seq = 1; seq <= count; seq++) {
    advance(c, r, jumps);
    events.push({ ...streamSignal(r), seq, run: c.run, at: c.wall, mono: c.mono } as RawEvent);
  }
  return { events, now: c.wall + HOUR, lastRun: c.run };
}
