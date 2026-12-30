// What feeds the device and what a source reads of it. A value a source lacks comes with the
// reason, never as zero.
import type { BatterySource } from "../engine/engine";

/**
 * What feeds the device: its battery, external power, a backup supply, or `unknown` when the
 * source cannot tell.
 * @since 0.3.0
 */
export type PowerSupply = "battery" | "external" | "ups" | "unknown";

/**
 * Why a reading lacks a value: `unsupported` when there is no such thing here, `unavailable` when
 * it gave none now, `unknown` when the source cannot tell which.
 * @since 0.3.0
 */
export type NoValue = "unsupported" | "unavailable" | "unknown";

/**
 * What an energy or a power is of.
 * @since 0.3.0
 */
export type PowerScope = "battery" | "processor" | "graphics" | "system";

/**
 * Whether the battery fills, drains or holds its level.
 * @since 0.3.0
 */
export type ChargeState = "charging" | "discharging" | "steady";

/**
 * An energy or a power as a source gives it.
 * @since 0.3.0
 */
export interface PowerMeasure {
  /** The number, never negative. */
  readonly value: number;
  /** What it is of. */
  readonly scope: PowerScope;
  /** True when the source works it out, false when it measures it. */
  readonly estimated: boolean;
}

/**
 * The power at one moment: what a source has, and why not for what it lacks.
 * @since 0.3.0
 */
export interface PowerReading {
  /** What feeds the device. */
  readonly supply: PowerSupply;
  /** What the battery does. Sessions keep the supply, not this. */
  readonly charge: ChargeState | NoValue;
  /** The battery's level, in percent from 0 to 100. */
  readonly level: number | NoValue;
  /**
   * Energy, in Wh. Of the battery it is what the battery holds; of any other scope, what that part
   * has drawn so far, a count that only grows.
   */
  readonly energy: PowerMeasure | NoValue;
  /** Power drawn now, in W. */
  readonly power: PowerMeasure | NoValue;
}

/**
 * The power as the engine reads it, beside the signals a battery is read at.
 * @since 0.3.0
 */
export interface PowerSource {
  /** The power now. */
  current(): PowerReading;
  /** Calls the listener when the supply changes; returns the unsubscribe. */
  onChange?(listener: () => void): () => void;
}

/**
 * An energy or a power as the history keeps it: measured unless it says estimated.
 * @since 0.3.0
 */
export interface KeptMeasure {
  /** The number. */
  readonly value: number;
  /** What it is of. */
  readonly scope: PowerScope;
  /** Set when the source worked it out. */
  readonly estimated?: true;
}

/**
 * What the history keeps of a reading: the supply and the values it had.
 * @since 0.3.0
 */
export interface PowerSample {
  /** What fed the device. */
  readonly supply: PowerSupply;
  /** The battery's level, in percent. */
  readonly level?: number;
  /** Energy, in Wh, as {@link PowerReading.energy} counts it. */
  readonly energy?: KeptMeasure;
  /** Power drawn then, in W. */
  readonly power?: KeptMeasure;
}

/** The four supplies. */
export const SUPPLIES: ReadonlySet<unknown> = new Set<PowerSupply>([
  "battery",
  "external",
  "ups",
  "unknown",
]);
const SCOPES: ReadonlySet<unknown> = new Set<PowerScope>([
  "battery",
  "processor",
  "graphics",
  "system",
]);

type Fields = Readonly<Record<string, unknown>>;

const isAmount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isLevel = (v: unknown): v is number => isAmount(v) && v <= 100;
const isFields = (v: unknown): v is Fields => typeof v === "object" && v !== null;
/** A number of a known scope; whether it is estimated is read apart. */
const isMeasure = (v: unknown): v is KeptMeasure =>
  isFields(v) && isAmount(v.value) && SCOPES.has(v.scope);

/** True for a measure as the history keeps it. */
export const isKeptMeasure = (v: unknown): v is KeptMeasure =>
  isMeasure(v) && (v.estimated === undefined || v.estimated === true);

const absentOr = (v: unknown, fits: (v: unknown) => boolean) => v === undefined || fits(v);

/** True when `o` has a supply and only values that check. */
export function isPowerSample(o: Fields): boolean {
  return (
    SUPPLIES.has(o.supply) &&
    absentOr(o.level, isLevel) &&
    absentOr(o.energy, isKeptMeasure) &&
    absentOr(o.power, isKeptMeasure)
  );
}

function kept(measure: PowerMeasure | NoValue): KeptMeasure | undefined {
  if (!isMeasure(measure)) return undefined;
  const { value, scope } = measure;
  return { value, scope, ...(measure.estimated === true && { estimated: true }) };
}

/** What the history keeps of a reading. A value that does not check is left out like a missing
 *  one, and a supply that is none of the four is `unknown`. */
export function powerSample(reading: PowerReading): PowerSample {
  const [energy, power] = [kept(reading.energy), kept(reading.power)];
  return {
    supply: SUPPLIES.has(reading.supply) ? reading.supply : "unknown",
    ...(isLevel(reading.level) && { level: reading.level }),
    ...(energy && { energy }),
    ...(power && { power }),
  };
}

const UNREAD: PowerReading = {
  supply: "unknown",
  charge: "unavailable",
  level: "unavailable",
  energy: "unsupported",
  power: "unsupported",
};

const STATES: ReadonlyMap<string, readonly [PowerSupply, ChargeState]> = new Map([
  ["discharging", ["battery", "discharging"]],
  ["charging", ["external", "charging"]],
  ["external", ["external", "steady"]],
]);

function fromBattery(reading: ReturnType<BatterySource["current"]>): PowerReading {
  if (!reading) return UNREAD;
  const [supply, charge] = STATES.get(reading.state) ?? (["unknown", "unknown"] as const);
  const none = reading.level === undefined;
  return {
    ...UNREAD,
    supply,
    charge: none ? "unsupported" : charge,
    level: reading.level ?? "unsupported",
  };
}

/**
 * A battery source as a power source with the supply and the level only: it reads no energy and
 * no power, and without a level there is no battery here.
 * @example
 * const engine = createEngine({ ...ports, power: powerFromBattery(battery) });
 * @since 0.3.0
 */
export function powerFromBattery(battery: BatterySource): PowerSource {
  return { current: () => fromBattery(battery.current()) };
}
