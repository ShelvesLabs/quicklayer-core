// The history as one self-describing file: units, unambiguous instants, sources and ids an
// importer can dedupe by. Pure, so the same history always exports the same text.
import type { KeptMeasure } from "../power/power";
import type { BatteryReading, Session } from "../sessions/sessions";
import type { PowerStretch, SupplyTimes } from "../sessions/stretches";
import { DAY } from "../shared/time";
import { earlierEntry } from "./earlier";
import { playOf } from "./ids";
import { stateEntries } from "./notes";
import { dailyKey, type DailyAggregate } from "./records";
import { retiredByDevice, revisionEntry } from "./revision-records";
import type { HistoryView } from "./store";
import { meanMs, seconds } from "./units";

/** What an export is written from. */
export interface ExportInput {
  /** The history to write. */
  readonly view: Pick<
    HistoryView,
    "sessions" | "daily" | "device" | "revised" | "earlier" | "notes"
  >;
  /** When the export is made, in ms since the epoch. */
  readonly now: number;
  /** The client's offset at `now`, with `Date#getTimezoneOffset` meaning. */
  readonly tzOffsetMin: number;
  /** The IANA time zone, written into the file when known. */
  readonly timeZone?: string;
}

type Mark = "start-uncertain" | "end-uncertain" | "sleep-uncertain" | "capped" | "clock-adjusted";

const instant = (ms: number) => new Date(ms).toISOString();
// A stored time no calendar has is an unknown one.
const dated = (ms: number) => (Number.isNaN(new Date(ms).getTime()) ? undefined : instant(ms));
// Idle and estimated time count by being there at all, so a little of it never rounds to none.
const someSeconds = (ms: number) => (ms > 0 ? Math.max(1, seconds(ms)) : 0);

/** The fields that say something: a zero, a false and an unknown are left out. */
const told = <T extends object>(fields: T): Partial<T> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value)) as Partial<T>;

function marks(s: Session): Mark[] {
  const f = s.flags;
  const out: Mark[] = [];
  if (f.startUncertain) out.push("start-uncertain");
  if (f.endUncertain) out.push("end-uncertain");
  if (f.suspendUncertain) out.push("sleep-uncertain");
  if (f.capped) out.push("capped");
  if (f.clockAdjusted) out.push("clock-adjusted");
  return out;
}

const named = (name: string | undefined) => (name !== undefined ? { name } : {});

const sessionDetails = (s: Session) =>
  told({
    idleSeconds: someSeconds(s.idleMs),
    uncertainSeconds: someSeconds(s.corrected?.uncertainMs ?? s.uncertainMs),
    noInputSeconds: someSeconds(s.noInputMs ?? 0),
    interruptions: s.interruptions,
    restarts: s.restarts,
    resumed: s.resumed,
    play: s.resumed ? playOf(s) : undefined,
    endReason: s.endReason !== "stop" && s.endReason,
    correctedAt: s.corrected && dated(s.corrected.at),
    origin: s.origin,
  });

const batteryEntry = (b: BatteryReading) => ({
  state: b.state,
  from: b.from,
  to: b.to,
  ...told({ used: b.used, usedSeconds: someSeconds(b.usedMs ?? 0), unplugged: b.unplugged }),
});

/** A measure under its unit's name. */
const measureEntry = (unit: "wh" | "watts", { value, ...of }: KeptMeasure) => ({
  [unit]: value,
  ...of,
});

const timesEntry = (times: SupplyTimes) =>
  Object.fromEntries(Object.entries(times).map(([supply, ms]) => [supply, seconds(ms)]));

const stretchEntry = (s: PowerStretch) => ({
  supply: s.supply,
  start: instant(s.start),
  seconds: seconds(s.ms),
  activeSeconds: seconds(s.activeMs),
  ...(s.from !== undefined && { from: s.from, to: s.to }),
  ...(s.energy && { energy: measureEntry("wh", s.energy) }),
  ...(s.power && { power: measureEntry("watts", s.power) }),
  ...(s.joined && { joined: s.joined }),
  ...(s.times && { times: timesEntry(s.times) }),
});

const powerEntries = (s: Session) => ({
  ...(s.battery ? { battery: batteryEntry(s.battery) } : {}),
  ...(s.stretches ? { stretches: s.stretches.map(stretchEntry) } : {}),
});

function sessionEntry(s: Session, device: string) {
  return {
    // An imported session keeps the id it arrived with, so it stays one entry on every device.
    id: s.device ? s.id : `${device}/${s.id}`,
    kind: "session",
    appId: s.appId,
    ...named(s.name),
    start: instant(s.start),
    end: instant(s.end),
    activeSeconds: seconds(s.activeMs),
    observedSeconds: seconds(s.corrected?.observedMs ?? s.activeMs),
    source: s.corrected ? "manual" : "observed",
    account: s.account ?? null,
    marks: marks(s),
    ...sessionDetails(s),
    ...powerEntries(s),
  };
}

/** The longest session, unless it is what a reader works out on its own. */
function longestSeconds(d: DailyAggregate): number {
  const longest = seconds(d.longestMs);
  return longest === seconds(meanMs(seconds(d.activeMs), d.sessions)) ? 0 : longest;
}

function dailyEntry(d: DailyAggregate) {
  return {
    id: dailyKey(d),
    kind: "daily",
    appId: d.appId,
    ...named(d.name),
    day: new Date(d.day * DAY).toISOString().slice(0, 10),
    start: instant(d.start),
    end: instant(d.end),
    account: d.account ?? null,
    sessions: d.sessions,
    activeSeconds: seconds(d.activeMs),
    corrected: d.corrected ?? 0,
    source: d.corrected ? "mixed" : "observed",
    ...told({ longestSeconds: longestSeconds(d), continued: d.continued, origin: d.origin }),
  };
}

/** The closed sessions, each as its entry. */
export const sessionEntries = ({
  sessions,
  device,
}: {
  readonly sessions: readonly Session[];
  readonly device: string;
}) => sessions.filter((s) => s.endReason !== "open").map((s) => sessionEntry(s, device));

/** What the user did to the sessions, when anything: a reader that knows nothing of it reads the
 *  sessions as observed. */
function revised({ revised: held }: ExportInput["view"]) {
  if (!held) return {};
  return {
    revisions: held.revisions.map(revisionEntry),
    retired: retiredByDevice(held.retired),
  };
}

/** The states the user gave to games, when any; the notes stay out of the file. */
function states({ notes }: ExportInput["view"]) {
  const entries = stateEntries(notes?.records ?? []);
  return entries.length > 0 ? { states: entries } : {};
}

/** The closed sessions and the daily totals of the view; open sessions wait for their end. */
export function exportHistory(input: ExportInput): string {
  const { view } = input;
  const sessions = view.revised?.observed ?? view.sessions;
  const entries = [...sessionEntries({ ...view, sessions }), ...view.daily.map(dailyEntry)].sort(
    (a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id),
  );
  const totals = (view.earlier ?? []).map(earlierEntry);
  const doc = {
    format: "quicklayer-history",
    version: 1,
    exportedAt: instant(input.now),
    timeZone: input.timeZone ?? null,
    // ISO 8601 sign: east of UTC is positive, the opposite of `getTimezoneOffset`.
    utcOffsetMinutes: input.tzOffsetMin === 0 ? 0 : -input.tzOffsetMin,
    durationUnit: "seconds",
    device: view.device,
    ...revised(view),
    ...states(view),
    entries: [...entries, ...totals.sort((a, b) => a.id.localeCompare(b.id))],
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}
