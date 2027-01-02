import { isHexId, isAppId } from "../sessions/events";
import type { Session } from "../sessions/sessions";
import { HOUR, DAY, dayIndex } from "../shared/time";

// The history's stored records and the pure rules over them.

/** How long and how much the history keeps. */
export interface RetentionPolicy {
  /** Days a finished session stays whole before folding into a daily total. */
  readonly retentionDays: number;
  /** Raw events of sessions that ended less than this ago are kept (restart merging, recovery). */
  readonly rawKeepMs: number;
  /** @deprecated Not read: raw events stay until the sessions they make are stored, however old. */
  readonly rawMaxAgeMs: number;
  /** Most raw events kept. */
  readonly maxRawEvents: number;
  /** Most finished sessions kept. */
  readonly maxSessions: number;
  /** Daily aggregates older than this are deleted. */
  readonly aggregateDays: number;
  /** Storage budget for the whole history, bytes. Above it, old sessions become daily aggregates; only then are the oldest aggregates deleted. */
  readonly quotaBytes: number;
  readonly keepEvents?: boolean;
}

/**
 * The retention used when none is given: 30 days of sessions, two years of daily totals, a 1 MB quota.
 */
export const DEFAULT_RETENTION: RetentionPolicy = {
  retentionDays: 30,
  rawKeepMs: 6 * HOUR,
  rawMaxAgeMs: 48 * HOUR,
  maxRawEvents: 2000,
  maxSessions: 2000,
  // Sized by the aggregate measurements in the quota tests: two years of heavy play fit.
  aggregateDays: 730,
  quotaBytes: 1_000_000,
};

/** The version of the stored records this build writes. */
export const SCHEMA_VERSION = 2;
/** The six keys every history stores its records under. */
export const KEYS = {
  meta: "meta",
  raw: "raw",
  sessions: "sessions",
  daily: "daily",
  corrections: "corrections",
  prefs: "prefs",
} as const;

/** One step per schema version: `migrations[n]` turns data of version n into n + 1. */
export type Migration = (data: Readonly<Record<string, unknown>>) => Record<string, unknown>;
/** Migration steps by the version they start from. */
export type Migrations = Readonly<Record<number, Migration>>;

/** The history's bookkeeping record. */
export interface Meta {
  /** The version of the stored records. */
  schema: number;
  /** The next event number. */
  nextSeq: number;
  /** The current run's number; it grows at each start. */
  run: number;
  /** Raw events dropped for lack of room. */
  overflow: number;
  /** This device's id in the history: random, made at the first open. */
  device: string;
  otherEditions?: readonly string[];
}

/** A closed session's active time as the user set it. */
export interface Correction {
  /** The corrected session's id. */
  readonly sessionId: string;
  /** The active time the user set, in ms. */
  readonly activeMs: number;
  /** When the user set it, in ms since the epoch. */
  readonly at: number;
}

/** The choices the history keeps. */
export interface Prefs {
  /** True while capture is paused. */
  paused: boolean;
  /** When the user last paused or resumed it, in ms since the epoch; absent for never. */
  pausedAt?: number;
  /** Whose play the statistics showed last: `signed-in`, `device` or an account's id. */
  scope?: string;
}

/** `ok`: read and written normally. `read-only`: data from a newer version, never overwritten. `reset`: unreadable data was replaced. */
export type StoreStatus = "ok" | "read-only" | "reset";

/** True for a non-null, non-array object. */
export const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** An app id as stored: a number or its decimal text; null otherwise. */
export function storedAppId(v: unknown): number | null {
  if (isAppId(v)) return v;
  if (typeof v !== "string" || !/^\d{1,10}$/.test(v)) return null;
  const id = Number(v);
  return isAppId(id) ? id : null;
}

/** A stored raw event, record or aggregate with an app id in decimal text, given back with the
 *  number; anything else as it is, for validation to keep or drop. */
export function withNumericAppId(v: unknown): unknown {
  if (!isObject(v) || typeof v.appId !== "string") return v;
  const id = storedAppId(v.appId);
  return id === null ? v : { ...v, appId: id };
}

/** True when `v` has the shape of a stored session. */
export function isSession(v: unknown): v is Session {
  if (!isObject(v)) return false;
  return (
    typeof v.id === "string" &&
    isAppId(v.appId) &&
    typeof v.start === "number" &&
    typeof v.end === "number" &&
    typeof v.activeMs === "number" &&
    isObject(v.flags) &&
    (v.account === undefined || isHexId(v.account)) &&
    (v.device === undefined || isHexId(v.device))
  );
}

/** True when `v` has the shape of a stored correction. */
export function isCorrection(v: unknown): v is Correction {
  return (
    isObject(v) &&
    typeof v.sessionId === "string" &&
    typeof v.activeMs === "number" &&
    typeof v.at === "number"
  );
}

/** Only tells this device's entries apart from another's; it guards nothing, so `Math.random` does. */
export function newDeviceId(): string {
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

/**
 * Reads a stored meta record; null when it is not one. A missing device id is made with `makeDevice`.
 */
export function readMeta(v: unknown, makeDevice: () => string = newDeviceId): Meta | null {
  if (!isObject(v) || typeof v.schema !== "number") return null;
  const num = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  return {
    schema: v.schema,
    nextSeq: num(v.nextSeq, 1),
    run: num(v.run, 0),
    overflow: num(v.overflow, 0),
    device: isHexId(v.device) ? v.device : makeDevice(),
    ...(Array.isArray(v.otherEditions) && { otherEditions: v.otherEditions.filter(isHexId) }),
  };
}

const SCOPE = /^(signed-in|device|[0-9a-f]{32})$/;

/** Reads the stored choices; anything unreadable means not paused and no scope kept. */
export function readPrefs(v: unknown): Prefs {
  if (!isObject(v)) return { paused: false };
  const scope = typeof v.scope === "string" && SCOPE.test(v.scope) ? v.scope : undefined;
  const pausedAt = Number.isSafeInteger(v.pausedAt) ? { pausedAt: v.pausedAt as number } : {};
  return { paused: v.paused === true, ...pausedAt, ...(scope && { scope }) };
}

/** Joins two lists of sessions, one entry per id; `b` wins over `a`. */
export function mergeSessions(a: readonly Session[], b: readonly Session[]): Session[] {
  const byId = new Map<string, Session>();
  for (const s of a) byId.set(s.id, s);
  for (const s of b) byId.set(s.id, s);
  return [...byId.values()].sort((x, y) => x.start - y.start || x.id.localeCompare(y.id));
}

/** The first schema named an aggregate `<app id>@d<day>`; the second keeps the day as a number and
 *  the device, which the store fills in on reading. */
export const MIGRATIONS: Migrations = {
  1: (data) => ({
    ...data,
    daily: Array.isArray(data.daily) ? data.daily.map(dayFromId) : data.daily,
  }),
};

function dayFromId(d: unknown): unknown {
  if (!isObject(d) || typeof d.id !== "string") return d;
  const { id, ...rest } = d;
  const day = Number(/@d(-?\d+)$/.exec(id)?.[1]);
  return Number.isInteger(day) ? { ...rest, day } : d;
}

/** Runs the migrations from `from` up to the current schema; null when a step is missing. */
export function migrate(
  data: Record<string, unknown>,
  from: number,
  migrations: Migrations,
): Record<string, unknown> | null {
  let current = data;
  for (let v = from; v < SCHEMA_VERSION; v++) {
    const step = migrations[v];
    if (!step) return null;
    current = step(current);
  }
  return current;
}

// What old sessions become past the retention or over the storage quota: one record per account,
// game, device and day keeps everything the ranker and the page read, so totals outlive the detail.

/** One account's play of one game on one device on one local day, folded from sessions. */
export interface DailyAggregate {
  /** The game's app id. */
  readonly appId: number;
  /** Local calendar day of the sessions' starts (`dayIndex`). */
  readonly day: number;
  /** The account's id, when known. */
  readonly account?: string;
  /** The device that recorded it. */
  readonly device: string;
  /**
   * The source an import brought its sessions from, as an opaque id; absent for recorded play.
   * @since 0.3.0
   */
  readonly origin?: string;
  /** The game's name, when known. */
  readonly name?: string;
  /** The first session's start, in ms since the epoch. */
  readonly start: number;
  /** The last session's end, in ms since the epoch. */
  readonly end: number;
  /** Sessions folded in. */
  readonly sessions: number;
  /** Their active time, in ms. */
  readonly activeMs: number;
  /** The longest of them, in ms. */
  readonly longestMs: number;
  /** Sessions that continued the game (soon after the previous one, after a sleep, or a quick restart). */
  readonly continued: number;
  /** Sessions whose time the user corrected. */
  readonly corrected?: number;
}

/** Unique per account, game, device and day; also the aggregate's id in an export. */
export function dailyKey(d: Pick<DailyAggregate, "appId" | "day" | "account" | "device">): string {
  return `${d.device}/${d.appId}/${d.day}/${d.account ?? "none"}`;
}

/** The longest gap between two sessions that still counts as continuing the game, in ms. */
export const CONTINUITY_GAP_MS = 2 * DAY;

/** True when `v` has the shape of a stored daily total. */
export function isDailyAggregate(v: unknown): v is DailyAggregate {
  if (!isObject(v)) return false;
  const o = v;
  return (
    Number.isInteger(o.day) &&
    isHexId(o.device) &&
    (o.account === undefined || isHexId(o.account)) &&
    isAppId(o.appId) &&
    typeof o.start === "number" &&
    typeof o.end === "number" &&
    typeof o.sessions === "number" &&
    typeof o.activeMs === "number"
  );
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Whether `s` continues the game after the previous session that ended at `prevEnd`. */
export function continues(s: Session, prevEnd: number | null, gapMs = CONTINUITY_GAP_MS): boolean {
  if (prevEnd === null) return false;
  return s.resumed || s.restarts > 0 || s.start - prevEnd <= gapMs;
}

function lastEndByApp(existing: readonly DailyAggregate[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const d of existing)
    out.set(d.appId, Math.max(out.get(d.appId) ?? Number.NEGATIVE_INFINITY, d.end));
  return out;
}

function addTo(
  target: Mutable<DailyAggregate>,
  s: Session,
  continued: boolean,
  corrected: boolean,
): void {
  target.start = Math.min(target.start, s.start);
  target.end = Math.max(target.end, s.end);
  target.sessions += 1;
  target.activeMs += s.activeMs;
  target.longestMs = Math.max(target.longestMs, s.activeMs);
  target.continued += continued ? 1 : 0;
  if (corrected) target.corrected = (target.corrected ?? 0) + 1;
  if (target.name === undefined && s.name !== undefined) target.name = s.name;
}

function emptyAggregate(s: Session, day: number, device: string): Mutable<DailyAggregate> {
  return {
    appId: s.appId,
    day,
    ...(s.account ? { account: s.account } : {}),
    device,
    ...(s.origin ? { origin: s.origin } : {}),
    start: s.start,
    end: s.end,
    sessions: 0,
    activeMs: 0,
    longestMs: 0,
    continued: 0,
  };
}

/** Folds sessions (oldest first) into daily aggregates, this device's unless the session names
 *  another, merging with existing ones of the same account, game, device and day. `corrected`
 *  names the sessions whose time the user set. */
export function foldIntoDaily(
  existing: readonly DailyAggregate[],
  sessions: readonly Session[],
  device: string,
  tzOffsetMin = 0,
  corrected: ReadonlySet<string> = new Set(),
): DailyAggregate[] {
  const byKey = new Map<string, Mutable<DailyAggregate>>(
    existing.map((d) => [dailyKey(d), { ...d }]),
  );
  const prevEnd = lastEndByApp(existing);
  for (const s of [...sessions].sort((a, b) => a.start - b.start)) {
    const day = dayIndex(s.start, tzOffsetMin);
    const from = s.device ?? device;
    const key = dailyKey({ appId: s.appId, day, account: s.account, device: from });
    const target = byKey.get(key) ?? emptyAggregate(s, day, from);
    addTo(target, s, continues(s, prevEnd.get(s.appId) ?? null), corrected.has(s.id));
    byKey.set(key, target);
    prevEnd.set(s.appId, Math.max(prevEnd.get(s.appId) ?? Number.NEGATIVE_INFINITY, s.end));
  }
  return [...byKey.values()].sort(
    (a, b) => a.start - b.start || dailyKey(a).localeCompare(dailyKey(b)),
  );
}
