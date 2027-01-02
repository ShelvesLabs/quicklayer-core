// A change checked before it becomes a revision: read as it would leave the sessions, and refused
// where that is no session a person could have played or one the history cannot take back.
import { type BuilderOptions, longestTimeOf, type Session } from "../sessions/sessions";
import { MINUTE, SECOND } from "../shared/time";
import { exportId, fullId, mayBeMarked } from "./ids";
import type { DailyAggregate } from "./records";
import { type FoldScope, type Retained, readSessions, unitsIn } from "./retention";
import { isRevision } from "./revision-records";
import {
  fullChange,
  isMade,
  isStanding,
  type Revision,
  type SessionChange,
  sessionsOf,
  type Unit,
} from "./revisions";

/**
 * Why a change is refused:
 * - `unknown`: no such session or revision, or it was taken back already;
 * - `open`: the session is running, or ended so recently that starting the game goes on with it;
 * - `folded`: the time is in a daily total, which keeps no session apart;
 * - `bad-game`: the game or the account given is not one;
 * - `bad-time`: it ends before it starts, or the time played is not whole seconds, a minute at
 *   least and no more than the session lasted;
 * - `too-long`: more time played than from its start to its end;
 * - `future`: it ends after now;
 * - `too-old`: it ended before the days the history keeps whole;
 * - `crosses`: the same device already played the same game then;
 * - `unlike`: the sessions to join are not of one game, account and device.
 * @since 0.3.0
 */
export type RevisionRefusal =
  | "unknown"
  | "open"
  | "folded"
  | "bad-game"
  | "bad-time"
  | "too-long"
  | "future"
  | "too-old"
  | "crosses"
  | "unlike";

/**
 * What became of a change. `crosses` has the ids of the sessions of other games, or of other
 * devices, that now run at the same time: worth telling, never a refusal.
 * @since 0.3.0
 */
export type RevisionOutcome =
  | { readonly ok: true; readonly revision: string; readonly crosses: readonly string[] }
  | { readonly ok: false; readonly reason: RevisionRefusal | "read-only" | "no-restore-point" };

/**
 * What would become of a change.
 * @since 0.3.0
 */
export type RevisionPreview =
  | { readonly ok: true; readonly crosses: readonly string[] }
  | { readonly ok: false; readonly reason: RevisionRefusal | "read-only" };

/** The history a change is read against. */
export interface Ground {
  readonly retained: Retained;
  readonly scope: FoldScope;
  readonly open: readonly Session[];
  readonly now: number;
  /** The first end of a session the history keeps whole. */
  readonly horizon: number;
  readonly options: BuilderOptions;
  /** The number of the revision. */
  readonly number: number;
}

export interface Proposal {
  readonly revision: Revision;
  readonly crosses: readonly string[];
}

type Reading = ReturnType<typeof readSessions>;

/** Whether starting the game again now could go on with the session. */
export function mayGoOn(s: Session, { now, options }: Pick<Ground, "now" | "options">): boolean {
  const gap = s.endReason === "recovered" ? options.recoveryGapMs : options.mergeGapMs;
  return s.device === undefined && !isMade(s.id) && now - s.end < gap;
}

function lost(id: string, { open, retained, scope }: Ground): RevisionRefusal {
  if (open.some((s) => exportId(s, scope.device) === id)) return "open";
  return mayBeMarked(retained.retired)(id) ? "folded" : "unknown";
}

type Found = readonly Session[] | RevisionRefusal;

/** The closed sessions a change names, or why one of them cannot change. */
function named(change: SessionChange, ground: Ground, reading: Reading): Found {
  const own = ground.scope.device;
  const among = change.kind === "include" ? reading.excluded : reading.sessions;
  const byId = new Map(among.map((s) => [exportId(s, own), s]));
  const ids = sessionsOf(change).map((id) => fullId(id, own));
  const missing = ids.find((id) => !byId.has(id));
  if (missing) return lost(missing, ground);
  const found = ids.map((id) => byId.get(id) as Session);
  return found.some((s) => mayGoOn(s, ground)) ? "open" : found;
}

/** Whole seconds, so a file carries the time as it was set. */
function playTime(ms: number): RevisionRefusal | null {
  return Number.isInteger(ms / SECOND) && ms >= MINUTE ? null : "bad-time";
}

/** Whether the time fits between two instants. */
const holds = (start: number, end: number, activeMs: number) =>
  Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && activeMs <= end - start;

type Of<K extends SessionChange["kind"]> = Extract<SessionChange, { readonly kind: K }>;

type Times = Pick<Session, "start" | "end" | "activeMs">;

/** Without new hours the time fits the session's own; new hours must hold it. */
function hoursFit(s: Session, { start, end, activeMs }: Times): RevisionRefusal | null {
  if (start === s.start && end === s.end) return activeMs > longestTimeOf(s) ? "too-long" : null;
  return holds(start, end, activeMs) ? null : "bad-time";
}

function timesFit(change: Of<"times">, [s]: readonly Session[]) {
  const { start = s.start, end = s.end, activeMs } = change;
  return playTime(activeMs) ?? hoursFit(s, { start, end, activeMs });
}

function addFits(change: Of<"add">) {
  return holds(change.start, change.end, change.activeMs) ? playTime(change.activeMs) : "bad-time";
}

const lane = (s: Session) => `${s.device ?? ""}/${s.appId}/${s.account ?? ""}`;

function joinFits(sessions: readonly Session[]) {
  if (new Set(sessions).size < 2) return "unknown";
  return new Set(sessions.map(lane)).size > 1 ? "unlike" : null;
}

const isInside = (cut: number, s: Session) =>
  Number.isSafeInteger(cut) && cut - s.start >= MINUTE && s.end - cut >= MINUTE;

const some = (sessions: readonly Session[]) => (sessions.length > 0 ? null : "unknown");

const SHAPES: {
  readonly [K in SessionChange["kind"]]: (
    change: Of<K>,
    sessions: readonly Session[],
    ground: Ground,
  ) => RevisionRefusal | null;
} = {
  times: timesFit,
  add: addFits,
  exclude: (_change, sessions) => some(sessions),
  include: (_change, sessions) => some(sessions),
  split: ({ cut }, [s]) => (isInside(cut, s) ? null : "bad-time"),
  join: (_change, sessions) => joinFits(sessions),
  move: ({ appId, account }, sessions) =>
    appId === undefined && account === undefined ? "bad-game" : some(sessions),
  undo: ({ revision }, _sessions, { retained }) =>
    isStanding(revision, retained.revisions) ? null : "unknown",
};

const shapeOf = (change: SessionChange, sessions: readonly Session[], ground: Ground) =>
  (SHAPES[change.kind] as (typeof SHAPES)["undo"])(change as never, sessions, ground);

/** The last revisions of the sessions a change touches, and the time it is to come after. */
function madeOver(
  change: SessionChange,
  { retained, scope }: Ground,
  sessions: readonly Session[],
) {
  const undone = change.kind === "undo" ? [change.revision] : [];
  const last = sessions.flatMap((s) => s.revised?.slice(-1) ?? []);
  const ids = new Set(sessionsOf(change));
  const touches = (r: Revision) =>
    last.includes(r.id) || undone.includes(r.id) || sessionsOf(r).some((id) => ids.has(id));
  const times = [
    ...retained.revisions.filter((r) => touches(r) || isUndoOf(r, undone)).map((r) => r.at),
    ...retained.corrections
      .filter((c) => ids.has(fullId(c.sessionId, scope.device)))
      .map((c) => c.at),
  ];
  return { over: [...new Set(last)], after: times.reduce((a, b) => Math.max(a, b), 0) };
}

const isUndoOf = (r: Revision, ids: readonly string[]) =>
  r.kind === "undo" && ids.includes(r.revision);

/** New hours go together: set apart from the others elsewhere, they may not meet. */
function withHours(change: SessionChange, [s]: readonly Session[]): SessionChange {
  if (change.kind !== "times" || (change.start ?? change.end) === undefined) return change;
  return { ...change, start: change.start ?? s.start, end: change.end ?? s.end };
}

function stamped(change: SessionChange, ground: Ground, sessions: readonly Session[]): Revision {
  const full = fullChange(withHours(change, sessions), ground.scope.device);
  const { over, after } = madeOver(full, ground, sessions);
  return {
    ...full,
    id: `${ground.scope.device}/r${ground.number}`,
    at: Math.max(ground.now, after + 1),
    ...(over.length > 0 && { over }),
  };
}

type Span = Pick<Session, "start" | "end">;

const meet = (a: Span, b: Span) => a.start < b.end && b.start < a.end;

const placeOf = (s: Session) => `${lane(s)}/${s.start}/${s.end}`;

const sameGame = (a: Session, b: Pick<Session, "appId" | "device">) =>
  a.appId === b.appId && (a.device ?? "") === (b.device ?? "");

/** What the changed sessions run beside only since the change. */
class Meetings {
  readonly changed: readonly Session[];

  constructor(
    private readonly before: readonly Session[],
    private readonly after: readonly Session[],
    private readonly ground: Ground,
  ) {
    const places = new Set(before.map(placeOf));
    this.changed = after.filter((s) => !places.has(placeOf(s)));
  }

  private isNew(s: Session, other: Span & { readonly id?: string }): boolean {
    return (
      meet(s, other) &&
      !this.before.some((b) => b.id !== other.id && sameGame(s, b) && meet(b, other))
    );
  }

  sessions(): (readonly [Session, Session])[] {
    const all = [...this.after, ...this.ground.open];
    return this.changed.flatMap((s) =>
      all.filter((o) => o.id !== s.id && this.isNew(s, o)).map((o) => [s, o] as const),
    );
  }

  inDays(): boolean {
    const own = this.ground.scope.device;
    const held = (d: DailyAggregate) => (d.device === own ? { ...d, device: undefined } : d);
    const days = this.ground.retained.daily.map(held);
    return this.changed.some((s) => days.some((d) => sameGame(s, d) && this.isNew(s, d)));
  }
}

const TIMES: readonly (readonly [RevisionRefusal, (s: Session, ground: Ground) => boolean])[] = [
  ["too-long", (s) => s.activeMs > longestTimeOf(s)],
  ["future", (s, { now }) => s.end > now],
  ["too-old", (s, { horizon }) => s.end < horizon],
];

/** An undo adds no time: with the clock set before a session it still takes its revision back. */
const timesFor = ({ kind }: SessionChange) =>
  kind === "undo" ? TIMES.filter(([reason]) => reason !== "future") : TIMES;

/** Why the sessions cannot be left like this, or the ones that now run at the same time. */
function settledIn(
  meetings: Meetings,
  ground: Ground,
  times = TIMES,
): readonly string[] | RevisionRefusal {
  const wrong = times.find(([, is]) => meetings.changed.some((s) => is(s, ground)));
  if (wrong) return wrong[0];
  const pairs = meetings.sessions();
  if (pairs.some(([a, b]) => sameGame(a, b))) return "crosses";
  if (meetings.inDays()) return "folded";
  return [...new Set(pairs.map(([, other]) => other.id))];
}

/** The revision a change makes, or why it is refused. */
export function propose(change: SessionChange, ground: Ground): Proposal | RevisionRefusal {
  const { retained, scope } = ground;
  const before = readSessions(retained, scope);
  const sessions = named(change, ground, before);
  if (typeof sessions === "string") return sessions;
  const wrong = shapeOf(change, sessions, ground);
  if (wrong) return wrong;
  const revision = stamped(change, ground, sessions);
  if (!isRevision(revision)) return "bad-game";
  const revisions = [...retained.revisions, revision];
  const after = readSessions({ ...retained, revisions }, scope);
  const meetings = new Meetings(before.sessions, after.sessions, ground);
  const crosses = settledIn(meetings, ground, timesFor(change));
  return typeof crosses === "string" ? crosses : { revision, crosses };
}

/** The sessions named with all they were made of, or null when one is unknown, goes on or is only
 *  a part of what was observed: a part cannot go for good and leave the rest. */
export function removable(sessionIds: readonly string[], ground: Ground): Unit[] | null {
  const own = ground.scope.device;
  const ids = new Set(sessionIds.map((id) => fullId(id, own)));
  const asked = (s: Session) => ids.has(exportId(s, own));
  const units = unitsIn(ground.retained, ground.scope).filter((unit) => partsOf(unit).some(asked));
  const parts = units.flatMap(partsOf);
  const whole = parts.length === ids.size && parts.every((s) => asked(s) && !mayGoOn(s, ground));
  return whole && ids.size > 0 ? units.map((unit) => ({ ...unit, changed: true })) : null;
}

const partsOf = (unit: Unit) => [...unit.sessions, ...unit.excluded];
