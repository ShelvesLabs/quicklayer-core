// Reads QuickLayer's own export back. Every field is checked and an entry that fails is skipped,
// never repaired: a missing session can be imported later, a wrong one cannot be told from play.
import { isKeptMeasure, type KeptMeasure, SUPPLIES } from "../power/power";
import { isAppId, isHexId } from "../sessions/events";
import {
  type BatteryReading,
  type EndReason,
  type Session,
  type SessionFlags,
} from "../sessions/sessions";
import { MAX_STRETCHES, type PowerStretch, type SupplyTimes } from "../sessions/stretches";
import { DAY, SECOND } from "../shared/time";
import { type EarlierTime, readEarlier } from "./earlier";
import { type NoteRecord, readState } from "./notes";
import { dailyKey, isObject, type DailyAggregate } from "./records";
import { readRetired, readRevision } from "./revision-records";
import type { Revision } from "./revisions";
import { meanMs } from "./units";
import { isOrigin } from "./plan";

/** A session read from an export file. */
export interface ImportedSession {
  /** Under the entry's own id, with its device and the observed time. */
  readonly session: Session;
  /** The time the user set, for an entry whose source is manual. */
  readonly correctedMs?: number;
  /**
   * When the user set it, in ms since the epoch, when the file says.
   * @since 0.2.4
   */
  readonly correctedAt?: number;
}

/** What reading an export gave. */
export interface ExportFile {
  /** The sessions that passed the checks. */
  readonly sessions: readonly ImportedSession[];
  /** The daily totals that passed the checks. */
  readonly daily: readonly DailyAggregate[];
  /** Entries skipped because a field did not check. */
  readonly malformed: number;
  /**
   * What the user did to the sessions; absent for nothing.
   * @since 0.3.0
   */
  readonly revisions?: readonly Revision[];
  /**
   * Ids, as `<device>/<id>`, of sessions that are not to come back; absent for none.
   * @since 0.3.0
   */
  readonly retired?: ReadonlySet<string>;
  /**
   * Totals of other sources with no date; absent for none.
   * @since 0.3.0
   */
  readonly earlier?: readonly EarlierTime[];
  /**
   * The states given to games, and from a backup the notes too; absent for none.
   * @since 0.3.0
   */
  readonly notes?: readonly NoteRecord[];
}

const MARKS = new Map<unknown, keyof SessionFlags>([
  ["start-uncertain", "startUncertain"],
  ["end-uncertain", "endUncertain"],
  ["sleep-uncertain", "suspendUncertain"],
  ["capped", "capped"],
  ["clock-adjusted", "clockAdjusted"],
]);

// A session ends with a sleep or with its game, never by its length: only a damaged file holds a
// time past ten years.
const MAX_SECONDS = (3650 * DAY) / SECOND;

/** No session is played after it: a date past it is a damaged one. */
const LAST_INSTANT = Date.UTC(2100, 0, 1);
const MAX_NAME = 2000;
const MAX_SESSIONS_A_DAY = 10_000;

function instant(v: unknown): number {
  const at = typeof v === "string" && v.endsWith("Z") ? Date.parse(v) : Number.NaN;
  return at >= 0 && at < LAST_INSTANT ? at : Number.NaN;
}
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isSeconds = (v: unknown): v is number => isCount(v) && v <= MAX_SECONDS;
const isLevel = (v: unknown) => typeof v === "number" && v >= 0 && v <= 100;
const isName = (v: unknown) => v === undefined || (typeof v === "string" && v.length <= MAX_NAME);
const isAccount = (v: unknown): v is string | null => v === null || isHexId(v);

type Entry = Record<string, unknown>;
type Checks = Readonly<Record<string, (v: unknown) => boolean>>;

const END_REASONS: ReadonlySet<unknown> = new Set<EndReason>(["stop", "suspend", "recovered"]);

// What an entry may say besides its required fields; a file may carry none of it.
const SESSION_DETAILS: Checks = {
  idleSeconds: isSeconds,
  uncertainSeconds: isSeconds,
  noInputSeconds: isSeconds,
  interruptions: isCount,
  restarts: isCount,
  resumed: (v) => typeof v === "boolean",
  play: isCount,
  endReason: (v) => END_REASONS.has(v),
  correctedAt: (v) => !Number.isNaN(instant(v)),
  origin: isOrigin,
};
const BATTERY_DETAILS: Checks = {
  used: (v) => Number.isFinite(v) && (v as number) > 0,
  usedSeconds: isCount,
  unplugged: (v) => v === true,
};
const DAILY_DETAILS: Checks = { longestSeconds: isCount, continued: isCount, origin: isOrigin };

const detailsFit = (e: Entry, checks: Checks) =>
  Object.entries(checks).every(([field, fits]) => e[field] === undefined || fits(e[field]));

const countIn = (v: unknown) => (v as number | undefined) ?? 0;
const secondsIn = (v: unknown) => countIn(v) * SECOND;

const originIn = (e: Entry) => (e.origin === undefined ? {} : { origin: e.origin as string });

const isBattery = (v: unknown): v is Entry =>
  isObject(v) &&
  isLevel(v.from) &&
  isLevel(v.to) &&
  (v.state === "charge" || v.state === "discharge") &&
  detailsFit(v, BATTERY_DETAILS);

function battery(v: unknown): BatteryReading | null | undefined {
  if (v === undefined) return undefined;
  if (!isBattery(v)) return null;
  return {
    state: v.state as BatteryReading["state"],
    from: v.from as number,
    to: v.to as number,
    ...(v.used !== undefined && { used: v.used as number }),
    ...(v.usedSeconds !== undefined && { usedMs: secondsIn(v.usedSeconds) }),
    ...(v.unplugged === true && { unplugged: true }),
  };
}

/** A measure written under its unit's name, or null when it does not check. */
function measureIn(v: unknown, unit: "wh" | "watts"): KeptMeasure | null {
  if (!isObject(v)) return null;
  const { scope, estimated } = v;
  const measure = { value: v[unit], scope, ...(estimated !== undefined && { estimated }) };
  return isKeptMeasure(measure) ? measure : null;
}

const MAX_SUPPLIES = SUPPLIES.size + 1;
const isSupply = (v: unknown) => SUPPLIES.has(v) || v === "asleep";

const isTimeOf = ([supply, seconds]: [string, unknown]) => isSupply(supply) && isCount(seconds);

const timesIn = (v: unknown): SupplyTimes =>
  Object.fromEntries(Object.entries(v as Entry).map(([supply, s]) => [supply, secondsIn(s)]));

const STRETCH_DETAILS: Checks = {
  from: isLevel,
  to: isLevel,
  energy: (v) => measureIn(v, "wh") !== null,
  power: (v) => measureIn(v, "watts") !== null,
  joined: (v) => isCount(v) && v > 1,
  times: (v) => isObject(v) && Object.keys(v).length > 1 && Object.entries(v).every(isTimeOf),
};

const isStretch = (v: unknown): v is Entry =>
  isObject(v) &&
  isSupply(v.supply) &&
  !Number.isNaN(instant(v.start)) &&
  isCount(v.seconds) &&
  isCount(v.activeSeconds) &&
  (v.from === undefined) === (v.to === undefined) &&
  detailsFit(v, STRETCH_DETAILS);

function stretchOf(e: Entry): PowerStretch {
  const [energy, power] = [measureIn(e.energy, "wh"), measureIn(e.power, "watts")];
  return {
    supply: e.supply as PowerStretch["supply"],
    start: instant(e.start),
    ms: secondsIn(e.seconds),
    activeMs: secondsIn(e.activeSeconds),
    ...(e.from !== undefined && { from: e.from as number, to: e.to as number }),
    ...(energy && { energy }),
    ...(power && { power }),
    ...(e.joined !== undefined && { joined: e.joined as number }),
    ...(e.times !== undefined && { times: timesIn(e.times) }),
  };
}

// A file's times are rounded to the second, each on its own.
const SLACK_MS = 2 * SECOND;

const isRead = ({ from, energy, power }: PowerStretch) =>
  from !== undefined || energy !== undefined || power !== undefined;

const readsNoStore = ({ energy }: PowerStretch) => energy?.scope !== "battery";

/** What a stretch may read by its supply: a battery's level falls, and what it holds is told only
 *  while it feeds the device. */
const READS: Readonly<Record<PowerStretch["supply"], (s: PowerStretch) => boolean>> = {
  battery: ({ from = 0, to = 0 }) => to <= from,
  external: readsNoStore,
  ups: readsNoStore,
  unknown: readsNoStore,
  asleep: (s) => s.activeMs === 0 && !isRead(s),
};

const readsFit = (s: PowerStretch) =>
  s.joined === undefined ? !s.times && READS[s.supply](s) : !isRead(s);

const total = (times: Iterable<number>) => [...times].reduce((sum, ms) => sum + ms, 0);

const timesFit = ({ ms, activeMs, times }: PowerStretch) =>
  activeMs <= ms + SLACK_MS &&
  (!times || Math.abs(total(Object.values(times)) - ms) <= MAX_SUPPLIES * SECOND);

/** Whether stretches are ones a session from `start` to `end` could keep. */
function fitIn(list: readonly PowerStretch[], start: number, end: number): boolean {
  const inside = (s: PowerStretch) =>
    s.start >= start - SLACK_MS && s.start + s.ms <= end + SLACK_MS;
  const covered = total(list.map((s) => s.ms));
  return (
    list.every((s) => inside(s) && readsFit(s) && timesFit(s)) &&
    covered <= end - start + list.length * SECOND
  );
}

/** An entry's stretches: nothing when it has none, null when one does not check. */
function stretches(v: unknown, start: number, end: number): PowerStretch[] | null | undefined {
  if (v === undefined) return undefined;
  const isList = Array.isArray(v) && v.length > 0 && v.length <= MAX_STRETCHES;
  if (!isList || !v.every(isStretch)) return null;
  const list = v.map(stretchOf);
  return fitIn(list, start, end) ? list : null;
}

function flags(v: unknown): SessionFlags | null {
  if (!Array.isArray(v) || v.some((mark) => !MARKS.has(mark))) return null;
  return Object.fromEntries(v.map((mark) => [MARKS.get(mark), true]));
}

/** The device an entry's id starts with, or nothing when the id is not text. */
const deviceOf = (id: unknown) => (typeof id === "string" ? id.slice(0, 32) : "");
const isSessionId = (id: unknown) =>
  isHexId(deviceOf(id)) && (id as string).length > 33 && (id as string)[32] === "/";
const isSource = (v: unknown) => v === "observed" || v === "manual";

function validSession(e: Entry, start: number, end: number): boolean {
  return (
    isSessionId(e.id) &&
    isAppId(e.appId) &&
    isName(e.name) &&
    start <= end &&
    isSeconds(e.activeSeconds) &&
    isSeconds(e.observedSeconds) &&
    isSource(e.source) &&
    isAccount(e.account) &&
    detailsFit(e, SESSION_DETAILS)
  );
}

const noInputIn = (e: Entry) =>
  e.noInputSeconds
    ? { noInputMs: secondsIn(Math.min(e.noInputSeconds as number, e.observedSeconds as number)) }
    : {};

const detailsOf = (e: Entry) => ({
  idleMs: secondsIn(e.idleSeconds),
  uncertainMs: secondsIn(e.uncertainSeconds),
  ...noInputIn(e),
  interruptions: countIn(e.interruptions),
  restarts: countIn(e.restarts),
  resumed: e.resumed === true,
  endReason: (e.endReason as EndReason | undefined) ?? "stop",
});

function sessionOf(
  e: Entry,
  start: number,
  end: number,
  marks: SessionFlags,
  read: Pick<Session, "battery" | "stretches">,
): Session {
  return {
    id: e.id as string,
    appId: e.appId as number,
    ...(e.name !== undefined ? { name: e.name as string } : {}),
    ...(e.account ? { account: e.account as string } : {}),
    device: deviceOf(e.id),
    ...originIn(e),
    start,
    end,
    activeMs: (e.observedSeconds as number) * SECOND,
    ...detailsOf(e),
    flags: marks,
    ...(read.battery ? { battery: read.battery } : {}),
    ...(read.stretches ? { stretches: read.stretches } : {}),
    ...(e.play !== undefined && { play: e.play as number }),
    firstSeq: 0,
    lastSeq: 0,
    originSeq: 0,
  };
}

function correctionOf(e: Entry): Pick<ImportedSession, "correctedMs" | "correctedAt"> {
  if (e.source !== "manual") return {};
  return {
    correctedMs: secondsIn(e.activeSeconds),
    ...(e.correctedAt !== undefined && { correctedAt: instant(e.correctedAt) }),
  };
}

function session(e: Entry): ImportedSession | null {
  if (e.kind !== "session") return null;
  const [start, end] = [instant(e.start), instant(e.end)];
  const marks = flags(e.marks);
  const reading = battery(e.battery);
  const parts = stretches(e.stretches, start, end);
  if (!validSession(e, start, end) || !marks || reading === null || parts === null) return null;
  const read = { battery: reading, stretches: parts };
  return { session: sessionOf(e, start, end, marks, read), ...correctionOf(e) };
}

const dayOf = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)
    ? Date.parse(`${v}T00:00:00Z`) / DAY
    : Number.NaN;

const isDayTotal = ({ sessions, activeSeconds, longestSeconds = 0 }: Entry) =>
  isCount(sessions) &&
  sessions > 0 &&
  sessions <= MAX_SESSIONS_A_DAY &&
  isCount(activeSeconds) &&
  activeSeconds <= sessions * MAX_SECONDS &&
  (longestSeconds as number) <= activeSeconds;

function validDaily(e: Entry, day: number, start: number, end: number): boolean {
  return (
    isHexId(deviceOf(e.id)) &&
    isAppId(e.appId) &&
    isName(e.name) &&
    Number.isInteger(day) &&
    start <= end &&
    isAccount(e.account) &&
    isDayTotal(e) &&
    // The days of any two time zones are never this far apart.
    Math.abs(day * DAY - start) < 3 * DAY &&
    (e.corrected === undefined || isCount(e.corrected)) &&
    detailsFit(e, DAILY_DETAILS)
  );
}

function dailyOf(
  e: Entry,
  key: Pick<DailyAggregate, "appId" | "day" | "account" | "device">,
  start: number,
  end: number,
): DailyAggregate {
  const activeMs = (e.activeSeconds as number) * SECOND;
  const sessions = e.sessions as number;
  return {
    appId: key.appId,
    day: key.day,
    ...(key.account ? { account: key.account } : {}),
    device: key.device,
    ...originIn(e),
    ...(e.name !== undefined ? { name: e.name as string } : {}),
    start,
    end,
    sessions,
    activeMs,
    longestMs:
      e.longestSeconds === undefined
        ? meanMs(e.activeSeconds as number, sessions)
        : secondsIn(e.longestSeconds),
    continued: countIn(e.continued),
    ...(e.corrected ? { corrected: e.corrected as number } : {}),
  };
}

function daily(e: Entry): DailyAggregate | null {
  const day = dayOf(e.day);
  const [start, end] = [instant(e.start), instant(e.end)];
  if (!validDaily(e, day, start, end)) return null;
  const key = {
    appId: e.appId as number,
    day,
    account: (e.account as string | null) ?? undefined,
    device: deviceOf(e.id),
  };
  return e.id === dailyKey(key) ? dailyOf(e, key, start, end) : null;
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

interface HistoryDoc extends Entry {
  readonly entries: readonly unknown[];
}

function isHistoryDoc(doc: unknown): doc is HistoryDoc {
  return (
    isObject(doc) &&
    doc.format === "quicklayer-history" &&
    doc.version === 1 &&
    doc.durationUnit === "seconds" &&
    isHexId(doc.device) &&
    Array.isArray(doc.entries)
  );
}

function readEntry(entry: unknown): ImportedSession | DailyAggregate | null {
  if (!isObject(entry)) return null;
  return entry.kind === "daily" ? daily(entry) : session(entry);
}

/** The entries of an export's text, or null when the text is not a QuickLayer history. */
export function readExport(text: string): ExportFile | null {
  const doc = parsed(text);
  if (!isHistoryDoc(doc)) return null;
  const isTotal = (entry: unknown): entry is Entry => isObject(entry) && entry.kind === "earlier";
  const totals = doc.entries.filter(isTotal);
  const file = entriesOf(doc.entries.filter((entry) => !isTotal(entry)));
  const whole = totals.length > 0 ? { ...file, ...earlierOf(totals, file.malformed) } : file;
  return withStates(doc, withRevisions(doc, whole));
}

function withRevisions(doc: HistoryDoc, file: ExportFile): ExportFile {
  if (doc.revisions === undefined && doc.retired === undefined) return file;
  return { ...file, ...revisionsOf(doc, file.malformed) };
}

function withStates(doc: HistoryDoc, file: ExportFile): ExportFile {
  if (!Array.isArray(doc.states)) return file;
  const notes = doc.states.map(readState).filter((read) => read !== null);
  const malformed = file.malformed + doc.states.length - notes.length;
  return { ...file, malformed, ...(notes.length > 0 && { notes }) };
}

function earlierOf(entries: readonly Entry[], malformed: number) {
  const earlier = entries.map(readEarlier).filter((read) => read !== null);
  return { malformed: malformed + entries.length - earlier.length, earlier };
}

function revisionsOf(doc: HistoryDoc, malformed: number) {
  const entries = Array.isArray(doc.revisions) ? doc.revisions : [];
  const revisions = entries.map(readRevision).filter((read) => read !== null);
  return {
    malformed: malformed + entries.length - revisions.length,
    revisions,
    retired: readRetired(doc.retired),
  };
}

/** The entries that check, and how many do not. */
export function entriesOf(entries: readonly unknown[]): ExportFile {
  const reads = entries.map(readEntry);
  const kept = reads.filter((read) => read !== null);
  return {
    sessions: kept.filter((read): read is ImportedSession => "session" in read),
    daily: kept.filter((read): read is DailyAggregate => !("session" in read)),
    malformed: reads.length - kept.length,
  };
}
