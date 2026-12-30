// The energy play used, from the sessions' stretches. Every figure says what it is of and how
// much time it stands on; a percent stays a percent of its own battery, and nothing is told where
// nothing was read.
import type { KeptMeasure, PowerScope } from "../power/power";
import type { Session } from "../sessions/sessions";
import { type PowerStretch, timeBySupply } from "../sessions/stretches";
import { HOUR } from "../shared/time";
import { BATTERY_MIN_MS } from "./habits";

/**
 * The least play on the battery a runtime is told from.
 * @since 0.3.0
 */
export const RUNTIME_MIN_MS = BATTERY_MIN_MS;

/**
 * The time under one supply.
 * @since 0.3.0
 */
export interface SupplyTime {
  /** What fed the device, or `asleep`. */
  readonly supply: PowerStretch["supply"];
  /** The time of its stretches, in ms. */
  readonly ms: number;
}

/**
 * What a battery lost while it fed the device.
 * @since 0.3.0
 */
export interface Drain {
  /** Percent of that device's battery, summed over the stretches. */
  readonly percent: number;
  /** The play time of those stretches, in ms. */
  readonly activeMs: number;
  /** How many stretches it was read from. */
  readonly stretches: number;
}

/**
 * The energy one part used, over the stretches that read it.
 * @since 0.3.0
 */
export interface EnergyUse {
  /** What it is of. */
  readonly scope: PowerScope;
  /** The energy, in Wh. */
  readonly wh: number;
  /** The time it was used over, in ms. */
  readonly ms: number;
  /** Its mean power over that time, in W. */
  readonly watts: number;
  /** True when any of it was estimated. */
  readonly estimated: boolean;
}

/**
 * The power one part drew, over the stretches that read it.
 * @since 0.3.0
 */
export interface PowerMean {
  /** What it is of. */
  readonly scope: PowerScope;
  /** The mean of the power read, in W, each stretch counting for its time. */
  readonly watts: number;
  /** The time of those stretches, in ms. */
  readonly ms: number;
  /** True when any of it was estimated. */
  readonly estimated: boolean;
}

/**
 * What some sessions' stretches say of the energy they used.
 * @since 0.3.0
 */
export interface EnergyFigures {
  /** The time under each supply, sleeps included. */
  readonly supplies: readonly SupplyTime[];
  /** The time the stretches cover, in ms. */
  readonly coveredMs: number;
  /** The time of the sessions from start to end, in ms: what `coveredMs` is a part of. */
  readonly sessionMs: number;
  /** Null where no level was read on the battery. */
  readonly drain: Drain | null;
  /** One entry for each part an energy was read of; empty where none was. */
  readonly energy: readonly EnergyUse[];
  /** One entry for each part a power was read of; empty where none was. */
  readonly power: readonly PowerMean[];
}

/**
 * About how long a full battery lasts in play, between two times: the level is read in whole
 * percents, so each stretch may be off by one. A level read wrong may put the true time outside.
 * @since 0.3.0
 */
export interface RuntimeRange {
  /** The shortest it lasts, in ms. */
  readonly fromMs: number;
  /** The longest it lasts, in ms. */
  readonly toMs: number;
}

/**
 * One device's figures.
 * @since 0.3.0
 */
export interface DeviceEnergy extends EnergyFigures {
  /** The device's id. */
  readonly device: string;
  /** How many of its sessions have stretches. */
  readonly sessions: number;
  /**
   * Percent of its battery per hour played on it, over the sessions with no idle time whose level
   * never rose on the battery; null below `RUNTIME_MIN_MS` of them.
   */
  readonly perHour: number | null;
  /** Read from the sessions `perHour` is; null below `RUNTIME_MIN_MS` of them, or when the level
   *  fell too little. */
  readonly runtime: RuntimeRange | null;
}

/**
 * Why two devices' figures do not compare: one has no reading, one has only its battery's
 * percent, they measured different parts, or one measured what the other estimated.
 * @since 0.3.0
 */
export type NotComparable = "no-reading" | "percent-only" | "other-scope" | "estimate";

/**
 * Two devices' mean power of the same part, read the same way, or why there is none.
 * @since 0.3.0
 */
export type EnergyComparison =
  | {
      readonly comparable: true;
      /** What both measured. */
      readonly scope: PowerScope;
      /** `energy` when it is the energy used over its time, `power` when it is the power read. */
      readonly from: "energy" | "power";
      /** Each one's mean power, in W, in the order given. */
      readonly watts: readonly [number, number];
      /** True when both are estimates, false when both were measured. */
      readonly estimated: boolean;
    }
  | { readonly comparable: false; readonly why: NotComparable };

const rounded = (value: number, digits: number) => Number(value.toFixed(digits));

const stretchesOf = (sessions: readonly Session[]) => sessions.flatMap((s) => s.stretches ?? []);

const supplyTimes = (stretches: readonly PowerStretch[]): SupplyTime[] =>
  [...timeBySupply(stretches)].map(([supply, ms]) => ({ supply, ms }));

/** A stretch on the battery with its levels, which fell or stayed. */
const drained = (s: PowerStretch): s is PowerStretch & { from: number; to: number } =>
  s.supply === "battery" && s.from !== undefined && s.to !== undefined;

function drainOf(stretches: readonly PowerStretch[]): Drain | null {
  const read = stretches.filter(drained);
  if (read.length === 0) return null;
  return {
    percent: read.reduce((sum, s) => sum + s.from - s.to, 0),
    activeMs: read.reduce((sum, s) => sum + s.activeMs, 0),
    stretches: read.length,
  };
}

interface Measured {
  readonly measure: KeptMeasure;
  readonly ms: number;
}

/** The measures of one kind, by what they are of; a stretch of no time measures nothing. */
function byScope(
  stretches: readonly PowerStretch[],
  kind: "energy" | "power",
): Map<PowerScope, Measured[]> {
  const scopes = new Map<PowerScope, Measured[]>();
  for (const s of stretches) {
    const measure = s[kind];
    if (!measure || s.ms === 0) continue;
    scopes.set(measure.scope, [...(scopes.get(measure.scope) ?? []), { measure, ms: s.ms }]);
  }
  return scopes;
}

const timeOf = (read: readonly Measured[]) => read.reduce((sum, m) => sum + m.ms, 0);
const anyEstimated = (read: readonly Measured[]) => read.some((m) => m.measure.estimated === true);

function energyUse(scope: PowerScope, read: readonly Measured[]): EnergyUse {
  const wh = read.reduce((sum, m) => sum + m.measure.value, 0);
  const ms = timeOf(read);
  return {
    scope,
    wh: rounded(wh, 3),
    ms,
    watts: rounded((wh * HOUR) / ms, 2),
    estimated: anyEstimated(read),
  };
}

function powerMean(scope: PowerScope, read: readonly Measured[]): PowerMean {
  const ms = timeOf(read);
  const weighed = read.reduce((sum, m) => sum + m.measure.value * m.ms, 0);
  return { scope, watts: rounded(weighed / ms, 2), ms, estimated: anyEstimated(read) };
}

function figures(sessions: readonly Session[]): EnergyFigures {
  const stretches = stretchesOf(sessions);
  return {
    supplies: supplyTimes(stretches),
    coveredMs: stretches.reduce((sum, s) => sum + s.ms, 0),
    sessionMs: sessions.reduce((sum, s) => sum + s.end - s.start, 0),
    drain: drainOf(stretches),
    energy: [...byScope(stretches, "energy")].map(([scope, read]) => energyUse(scope, read)),
    power: [...byScope(stretches, "power")].map(([scope, read]) => powerMean(scope, read)),
  };
}

/**
 * What a session's stretches say of the energy it used: with no battery, only the supply and the
 * time. Null for a session no power source was read in.
 * @since 0.3.0
 * @example
 * const energy = sessionEnergy(session);
 * energy?.drain; // { percent: 12, activeMs: 3_600_000, stretches: 1 }, or null
 * energy?.energy; // [{ scope: "battery", wh: 5.4, ms: 3_600_000, watts: 5.4, estimated: false }]
 */
export function sessionEnergy(session: Session): EnergyFigures | null {
  return session.stretches ? figures([session]) : null;
}

/** Whether the level fell all along on the battery. One that rose was read wrong or charged
 *  unseen, and joined stretches no longer tell. */
function fellThrough(stretches: readonly PowerStretch[]): boolean {
  const awake = stretches.filter((s) => s.supply !== "asleep" || s.joined);
  return awake.every((s, i) => {
    if (s.joined) return !timeBySupply([s]).has("battery");
    const before = awake[i - 1];
    return i === 0 || !drained(before) || !drained(s) || s.from <= before.to;
  });
}

/** The drain a rate is told from: sessions with no idle time, whose battery fed play alone, and
 *  whose level fell all along. */
const playDrain = (sessions: readonly Session[]) =>
  drainOf(stretchesOf(sessions.filter((s) => s.idleMs === 0 && fellThrough(s.stretches ?? []))));

const enough = (drain: Drain | null): drain is Drain =>
  drain !== null && drain.activeMs >= RUNTIME_MIN_MS;

function perHour(drain: Drain | null): number | null {
  return enough(drain) ? rounded((drain.percent * HOUR) / drain.activeMs, 1) : null;
}

/** Each stretch's fall is known to one percent, so the whole fall to one for each of them. */
function runtime(drain: Drain | null): RuntimeRange | null {
  if (!enough(drain) || drain.percent <= drain.stretches) return null;
  const whole = 100 * drain.activeMs;
  return {
    fromMs: Math.round(whole / (drain.percent + drain.stretches)),
    toMs: Math.round(whole / (drain.percent - drain.stretches)),
  };
}

function deviceEnergy(device: string, sessions: readonly Session[]): DeviceEnergy {
  const drain = playDrain(sessions);
  return {
    device,
    sessions: sessions.filter((s) => s.stretches).length,
    ...figures(sessions),
    perHour: perHour(drain),
    runtime: runtime(drain),
  };
}

/**
 * The figures of each device the sessions were played on, `own` being this one's id. A device's
 * percent is of its own battery, so nothing here adds two devices.
 * @since 0.3.0
 * @example
 * const [here] = energyByDevice(view.sessions, deviceId);
 * here.perHour; // 14.5 percent an hour, or null under half an hour of play on the battery
 * here.runtime; // { fromMs, toMs }: a full battery lasts between the two
 */
export function energyByDevice(sessions: readonly Session[], own: string): DeviceEnergy[] {
  const devices = new Map<string, Session[]>();
  for (const s of sessions) {
    const device = s.device ?? own;
    devices.set(device, [...(devices.get(device) ?? []), s]);
  }
  return [...devices].map(([device, played]) => deviceEnergy(device, played));
}

const SCOPES: readonly PowerScope[] = ["system", "battery", "processor", "graphics"];

type Way = readonly [from: "energy" | "power", scope: PowerScope];

/** Each part by each way of measuring it, the energy used over its time first. */
const WAYS: readonly Way[] = (["energy", "power"] as const).flatMap((from) =>
  SCOPES.map((scope): Way => [from, scope]),
);

const drawnIn = (f: EnergyFigures, [from, scope]: Way) => f[from].find((m) => m.scope === scope);

function measuredBy(a: EnergyFigures, b: EnergyFigures, way: Way): EnergyComparison | null {
  const [one, other] = [drawnIn(a, way), drawnIn(b, way)];
  if (!one || !other) return null;
  if (one.estimated !== other.estimated) return { comparable: false, why: "estimate" };
  const [from, scope] = way;
  const watts = [one.watts, other.watts] as const;
  return { comparable: true, scope, from, watts, estimated: one.estimated };
}

/** The first part both measured the same way, or that one of them only estimated. */
function common(a: EnergyFigures, b: EnergyFigures): EnergyComparison | undefined {
  const found = WAYS.map((way) => measuredBy(a, b, way)).filter((each) => each !== null);
  return found.find((each) => each.comparable) ?? found[0];
}

const hasWatts = (f: EnergyFigures) => f.energy.length + f.power.length > 0;

function whyNot(a: EnergyFigures, b: EnergyFigures): NotComparable {
  const bare = [a, b].filter((f) => !hasWatts(f));
  if (bare.length === 0) return "other-scope";
  return bare.some((f) => f.drain === null) ? "no-reading" : "percent-only";
}

/**
 * Two devices' mean power, when both measured the same part in the same way. A percent is never
 * compared: it is of each one's own battery.
 * @since 0.3.0
 * @example
 * const [a, b] = energyByDevice(view.sessions, deviceId);
 * const answer = compareEnergy(a, b);
 * if (!answer.comparable) answer.why; // "no-reading", "percent-only", "other-scope" or "estimate"
 */
export function compareEnergy(a: EnergyFigures, b: EnergyFigures): EnergyComparison {
  return common(a, b) ?? { comparable: false, why: whyNot(a, b) };
}
