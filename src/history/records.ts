import { isHexId, isAppId } from "../sessions/events";
import type { Session } from "../sessions/sessions";
import { HOUR, DAY, dayIndex } from "../shared/time";

// The history's stored records and the pure rules over them.

export interface RetentionPolicy {
  readonly retentionDays: number;
  /** Raw events of sessions that ended less than this ago are kept (restart merging, recovery). */
  readonly rawKeepMs: number;
  /** Raw events older than this are dropped even for a session that never ended. */
  readonly rawMaxAgeMs: number;
  readonly maxRawEvents: number;
  readonly maxSessions: number;
  /** Daily aggregates older than this are deleted. */
  readonly aggregateDays: number;
  /** Storage budget for the whole history, bytes. Above it, old sessions become daily aggregates; only then are the oldest aggregates deleted. */
  readonly quotaBytes: number;
}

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

export const SCHEMA_VERSION = 2;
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
export type Migrations = Readonly<Record<number, Migration>>;

export interface Meta {
  schema: number;
  nextSeq: number;
  run: number;
  overflow: number;
  /** This device's id in the history: random, made at the first open. */
  device: string;
}

/** A closed session's active time as the user set it. */
export interface Correction {
  readonly sessionId: string;
  readonly activeMs: number;
  readonly at: number;
}

export interface Prefs {
  paused: boolean;
}

/** `ok`: read and written normally. `read-only`: data from a newer version, never overwritten. `reset`: unreadable data was replaced. */
export type StoreStatus = "ok" | "read-only" | "reset";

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

export function readMeta(v: unknown, makeDevice: () => string = newDeviceId): Meta | null {
  if (!isObject(v) || typeof v.schema !== "number") return null;
  const num = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  return {
    schema: v.schema,
    nextSeq: num(v.nextSeq, 1),
    run: num(v.run, 0),
    overflow: num(v.overflow, 0),
    device: isHexId(v.device) ? v.device : makeDevice(),
  };
}

export function readPrefs(v: unknown): Prefs {
  return { paused: isObject(v) && v.paused === true };
}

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

export interface DailyAggregate {
  readonly appId: number;
  /** Local calendar day of the sessions' starts (`dayIndex`). */
  readonly day: number;
  readonly account?: string;
  readonly device: string;
  readonly name?: string;
  readonly start: number;
  readonly end: number;
  readonly sessions: number;
  readonly activeMs: number;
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

export const CONTINUITY_GAP_MS = 2 * DAY;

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
