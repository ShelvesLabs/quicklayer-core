// The revisions as they are stored and as a history file carries them: every field checked, and an
// entry that fails is skipped, never repaired.
import { isAppId, isHexId } from "../sessions/events";
import { deviceIn, markOf } from "./ids";
import { isObject } from "./records";
import { type Revision, type SessionChange, withoutLooseUndos } from "./revisions";
import { seconds, wholeMs } from "./units";

type Entry = Record<string, unknown>;
type Check = (v: unknown) => boolean;
type Checks = Readonly<Record<string, Check>>;

const MAX_ID = 300;
const MAX_NAME = 2000;
const MAX_IDS = 50_000;
/** No session is played after it: a date past it is a damaged one. */
const LAST_INSTANT = Date.UTC(2100, 0, 1);
/** Longer than any session: a time past it is a damaged one. */
const LONGEST_ACTIVE = 3650 * 24 * 60 * 60 * 1000;

const REVISION_ID = /^[0-9a-f]{32}\/r\d{1,12}$/;

const isRevisionId: Check = (v) => typeof v === "string" && REVISION_ID.test(v);
const isSessionId: Check = (v) =>
  typeof v === "string" && /^[0-9a-f]{32}\/./.test(v) && v.length <= MAX_ID;
const listOf =
  (fits: Check): Check =>
  (v) =>
    Array.isArray(v) && v.length > 0 && v.length <= MAX_IDS && v.every(fits);
const isInstant: Check = (v) =>
  Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) < LAST_INSTANT;
const isActive: Check = (v) =>
  Number.isSafeInteger(v) && (v as number) > 0 && (v as number) <= LONGEST_ACTIVE;
const isName: Check = (v) => typeof v === "string" && v.length <= MAX_NAME;
const maybe =
  (fits: Check): Check =>
  (v) =>
    v === undefined || fits(v);

const HOURS = { start: isInstant, end: isInstant, activeMs: isActive };

const KINDS: Readonly<Record<SessionChange["kind"], Checks>> = {
  times: {
    session: isSessionId,
    start: maybe(isInstant),
    end: maybe(isInstant),
    activeMs: isActive,
  },
  add: { appId: isAppId, name: maybe(isName), account: maybe(isHexId), ...HOURS },
  exclude: { sessions: listOf(isSessionId) },
  include: { sessions: listOf(isSessionId) },
  split: { session: isSessionId, cut: isInstant },
  join: { sessions: listOf(isSessionId) },
  move: {
    sessions: listOf(isSessionId),
    appId: maybe(isAppId),
    name: maybe(isName),
    account: maybe((v) => v === null || isHexId(v)),
  },
  undo: { revision: isRevisionId },
};

const STAMP: Checks = { id: isRevisionId, at: isInstant, over: maybe(listOf(isRevisionId)) };

const fits = (v: Entry, checks: Checks) =>
  Object.entries(checks).every(([field, check]) => check(v[field]));

const inOrder = (v: Entry) =>
  v.start === undefined || v.end === undefined || (v.start as number) < (v.end as number);

export function isRevision(v: unknown): v is Revision {
  if (!isObject(v) || typeof v.kind !== "string" || !Object.hasOwn(KINDS, v.kind)) return false;
  return fits(v, STAMP) && fits(v, KINDS[v.kind as SessionChange["kind"]]) && inOrder(v);
}

/** What the user did to the sessions, as the history holds it. */
export interface Revisions {
  readonly revisions: readonly Revision[];
  /** Marks of the sessions that are not to come back. */
  readonly retired: ReadonlySet<string>;
}

export const NO_REVISIONS: Revisions = { revisions: [], retired: new Set() };

/** The marks by device, each without the device's name, so that a thousand take little room. */
export function retiredByDevice(retired: ReadonlySet<string>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const id of [...retired].sort()) {
    const device = deviceIn(id);
    out[device] ??= [];
    out[device].push(id.slice(33));
  }
  return out;
}

/** The marks read back; a full id kept there by an earlier form is read as its mark. */
export function readRetired(v: unknown): Set<string> {
  if (!isObject(v)) return new Set();
  const lists = Object.entries(v).filter(([, ids]) => Array.isArray(ids));
  return new Set(
    lists
      .flatMap(([device, ids]) => (ids as unknown[]).map((id) => `${device}/${id}`))
      .filter(isSessionId)
      .map(markOf),
  );
}

/** What the history's key says of the history the revisions were written with. */
export interface Beside {
  /** The last end among the sessions and daily totals kept then. */
  readonly seen?: number;
  /** When a mark was last given: none stands for a session that started later. */
  readonly asOf?: number;
  /** The next number when a revision or a mark was last given: the device gives none below it. */
  readonly next?: number;
}

/** The revisions as read from the history's key. */
export type StoredRevisions = Revisions & Beside;

const BESIDE = ["seen", "asOf", "next"] as const;

/** The value kept under the history's key. */
export const storedRevisions = ({ revisions, retired }: Revisions, beside: Beside = {}) => ({
  list: revisions,
  retired: retiredByDevice(retired),
  ...Object.fromEntries(BESIDE.filter((f) => beside[f] !== undefined).map((f) => [f, beside[f]])),
});

/** The stored value read back; null when it is not one. */
export function readStored(v: unknown): StoredRevisions | null {
  if (!isObject(v) || !Array.isArray(v.list)) return null;
  return {
    revisions: withoutLooseUndos(v.list.filter(isRevision)),
    retired: readRetired(v.retired),
    ...Object.fromEntries(BESIDE.filter((f) => isInstant(v[f])).map((f) => [f, v[f]])),
  };
}

const INSTANTS = ["at", "start", "end", "cut"] as const;

const written = (ms: unknown) => new Date(ms as number).toISOString();
const readInstant = (v: unknown) =>
  typeof v === "string" && v.endsWith("Z") ? Date.parse(v) : Number.NaN;

const mapped = (entry: Entry, to: (v: unknown) => unknown) =>
  Object.fromEntries(
    INSTANTS.filter((field) => entry[field] !== undefined).map((f) => [f, to(entry[f])]),
  );

/** A revision as a file carries it: instants in UTC, times in seconds. */
export function revisionEntry(revision: Revision): Entry {
  const { activeMs, ...rest }: Entry = { ...revision };
  return {
    ...rest,
    ...mapped(rest, written),
    ...(activeMs !== undefined && { activeSeconds: seconds(activeMs as number) }),
  };
}

/** A file's entry as a revision, or null when a field does not check. */
export function readRevision(entry: unknown): Revision | null {
  if (!isObject(entry)) return null;
  const { activeSeconds, ...rest } = entry;
  const read = {
    ...rest,
    ...mapped(rest, readInstant),
    ...(activeSeconds !== undefined && { activeMs: wholeMs(activeSeconds) }),
  };
  return isRevision(read) ? read : null;
}
