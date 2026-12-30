// A session's time by what fed the device. A stretch goes from the first reading of a supply to
// the last, so every number in it has a reading at both ends; a sleep is a stretch of its own.
import type { KeptMeasure, PowerSample, PowerSupply } from "../power/power";

/**
 * A part of a session under one supply, from the first reading of it to the last, or a sleep.
 * The time between two stretches is of neither: the supply changed somewhere in it.
 * @since 0.3.0
 */
export interface PowerStretch {
  /** What fed the device, or `asleep` while it slept. */
  readonly supply: PowerSupply | "asleep";
  /** When it began, in ms since the epoch. */
  readonly start: number;
  /** How long it lasted, in ms. */
  readonly ms: number;
  /** The play time in it, in ms. */
  readonly activeMs: number;
  /** The battery's level at its first reading, in percent; set, with `to`, when every reading
   *  had one. */
  readonly from?: number;
  /** The battery's level at its last reading. */
  readonly to?: number;
  /**
   * The energy used in it, in Wh; set when every reading had one of the same scope. The battery's
   * counts only on the battery.
   */
  readonly energy?: KeptMeasure;
  /** The mean of the power read in it, in W; set when every reading had one of the same scope. */
  readonly power?: KeptMeasure;
  /**
   * How many stretches it stands for, in a session with more than {@link MAX_STRETCHES}: the
   * shortest ones as one, their times added, under the supply most of that time had.
   */
  readonly joined?: number;
  /** The time each supply had in a joined stretch, in ms; set when there was more than one. */
  readonly times?: SupplyTimes;
}

/**
 * Time by what fed the device, in ms.
 * @since 0.3.0
 */
export type SupplyTimes = Readonly<Partial<Record<PowerStretch["supply"], number>>>;

/**
 * The most stretches a session keeps.
 * @since 0.3.0
 */
export const MAX_STRETCHES = 8;

/** One measure over the readings of a stretch. */
interface Tally {
  readonly scope: KeptMeasure["scope"];
  readonly first: number;
  readonly last: number;
  readonly sum: number;
  readonly count: number;
  readonly estimated: boolean;
}

/** A stretch while its session is built. A tally is null once a reading lacked the measure. */
export interface StretchDraft {
  readonly supply: PowerSupply | "asleep";
  readonly start: number;
  end: number;
  /** The session's play time at the first and at the last reading. */
  readonly activeFrom: number;
  activeTo: number;
  level: Tally | null;
  energy: Tally | null;
  power: Tally | null;
  /** False once a sleep or a restart came: the next reading starts another stretch. */
  open: boolean;
}

type Reading = PowerSample & { readonly changed?: true };

const levelOf = ({ level }: PowerSample): KeptMeasure | undefined =>
  level === undefined ? undefined : { value: level, scope: "battery" };

const tallyOf = (measure: KeptMeasure | undefined): Tally | null =>
  measure
    ? {
        scope: measure.scope,
        first: measure.value,
        last: measure.value,
        sum: measure.value,
        count: 1,
        estimated: measure.estimated === true,
      }
    : null;

/** The tally with one more reading; none when the reading lacks the measure, has it of another
 *  scope, or a count that only grows went back. */
function tallied(
  tally: Tally | null,
  measure: KeptMeasure | undefined,
  grows = false,
): Tally | null {
  if (!tally || measure?.scope !== tally.scope) return null;
  if (grows && measure.value < tally.last) return null;
  return {
    ...tally,
    last: measure.value,
    sum: tally.sum + measure.value,
    count: tally.count + 1,
    estimated: tally.estimated || measure.estimated === true,
  };
}

/** On the battery, a level above the last one: it was charged in between. The stored energy
 *  does not tell: a gauge reads a little more of it when the load drops. */
const rose = ({ level }: StretchDraft, read: PowerSample) =>
  read.level !== undefined && level !== null && read.level > level.last;

const goesOn = (s: StretchDraft, read: PowerSample) => s.supply !== "battery" || !rose(s, read);

function begin(read: PowerSample, t: number, activeMs: number): StretchDraft {
  return {
    supply: read.supply,
    start: t,
    end: t,
    activeFrom: activeMs,
    activeTo: activeMs,
    level: tallyOf(levelOf(read)),
    energy: tallyOf(read.energy),
    power: tallyOf(read.power),
    open: true,
  };
}

function extend(s: StretchDraft, read: Reading, t: number, activeMs: number): void {
  s.end = t;
  s.activeTo = activeMs;
  s.level = tallied(s.level, levelOf(read));
  s.energy = tallied(s.energy, read.energy, read.energy?.scope !== "battery");
  // The power read at a change is already drawn under the new supply.
  if (!read.changed) s.power = tallied(s.power, read.power);
}

/** The last stretch, while a reading may still add to it. */
function lastOpen(stretches: readonly StretchDraft[], read: PowerSample): StretchDraft | undefined {
  const last = stretches.at(-1);
  return last?.open && goesOn(last, read) ? last : undefined;
}

/**
 * Takes a reading at `t`, with the session's play time then. It goes on with the last stretch
 * when the supply is the same; when the source told of the change, the last stretch goes up to
 * it, since the supply was the old one until that moment.
 */
export function addReading(
  stretches: StretchDraft[],
  read: Reading,
  t: number,
  activeMs: number,
): void {
  const last = lastOpen(stretches, read);
  const same = last?.supply === read.supply;
  if (last && (same || read.changed)) extend(last, read, t, activeMs);
  if (same) return;
  endStretch(stretches);
  stretches.push(begin(read, t, activeMs));
}

/** The next reading starts another stretch. */
export function endStretch(stretches: readonly StretchDraft[]): void {
  const last = stretches.at(-1);
  if (last) last.open = false;
}

/** A sleep the session went through, in a session read through a power source. */
export function addSleep(stretches: StretchDraft[], from: number, to: number): void {
  if (stretches.length === 0) return;
  endStretch(stretches);
  stretches.push({
    supply: "asleep",
    start: from,
    end: to,
    activeFrom: 0,
    activeTo: 0,
    level: null,
    energy: null,
    power: null,
    open: false,
  });
}

const rounded = (value: number, digits: number) => Number(value.toFixed(digits));

const measure = (value: number, digits: number, { scope, estimated }: Tally): KeptMeasure => ({
  value: rounded(value, digits),
  scope,
  ...(estimated && { estimated }),
});

/** What the battery lost, or what another part's count grew by. */
const change = ({ scope, first, last }: Tally) =>
  scope === "battery" ? first - last : last - first;

/** The battery's energy measures a use only while the battery feeds the device. */
const measuresUse = ({ energy, supply }: StretchDraft) =>
  energy?.scope !== "battery" || supply === "battery";

/** What the readings say was used. One reading measures no use, and neither does a battery that
 *  ended with more than it began with. */
function energyUsed(s: StretchDraft): KeptMeasure | undefined {
  if (!s.energy || s.energy.count < 2 || !measuresUse(s)) return undefined;
  const used = change(s.energy);
  return used < 0 ? undefined : measure(used, 3, s.energy);
}

function frozen(s: StretchDraft, shift: number): PowerStretch {
  const energy = energyUsed(s);
  return {
    supply: s.supply,
    start: s.start + shift,
    ms: s.end - s.start,
    activeMs: s.activeTo - s.activeFrom,
    ...(s.level && { from: s.level.first, to: s.level.last }),
    ...(energy && { energy }),
    ...(s.power && { power: measure(s.power.sum / s.power.count, 2, s.power) }),
  };
}

const byStart = (a: PowerStretch, b: PowerStretch) => a.start - b.start;

/** The time each supply had, in the order they came; a joined stretch gives each its own. */
export function timeBySupply(
  stretches: readonly PowerStretch[],
): Map<PowerStretch["supply"], number> {
  const time = new Map<PowerStretch["supply"], number>();
  for (const s of stretches)
    for (const [supply, ms] of Object.entries(s.times ?? { [s.supply]: s.ms }))
      time.set(
        supply as PowerStretch["supply"],
        (time.get(supply as PowerStretch["supply"]) ?? 0) + ms,
      );
  return time;
}

/** Several stretches as one that says so: their times added, and no level or energy, which
 *  would be of none of them. */
function joined(stretches: readonly PowerStretch[]): PowerStretch {
  const inOrder = [...stretches].sort(byStart);
  const time = [...timeBySupply(inOrder)];
  return {
    supply: time.reduce((most, each) => (each[1] > most[1] ? each : most))[0],
    start: inOrder[0].start,
    ms: inOrder.reduce((sum, s) => sum + s.ms, 0),
    activeMs: inOrder.reduce((sum, s) => sum + s.activeMs, 0),
    joined: inOrder.length,
    ...(time.length > 1 && { times: Object.fromEntries(time) }),
  };
}

function capped(stretches: PowerStretch[]): PowerStretch[] {
  if (stretches.length <= MAX_STRETCHES) return stretches;
  const longestFirst = [...stretches].sort((a, b) => b.ms - a.ms || byStart(a, b));
  const kept = longestFirst.slice(0, MAX_STRETCHES - 1);
  return [...kept, joined(longestFirst.slice(MAX_STRETCHES - 1))].sort(byStart);
}

/** The stretches as a session keeps them, dated by its `shift`, or nothing for a session no power
 *  source was read in. */
export function keptStretches(
  drafts: readonly StretchDraft[],
  shift: number,
): PowerStretch[] | undefined {
  return drafts.length > 0 ? capped(drafts.map((s) => frozen(s, shift))) : undefined;
}
