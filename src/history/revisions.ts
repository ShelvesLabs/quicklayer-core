// What the user did to closed sessions, kept beside what was observed: the sessions read as the
// revisions in force leave them, and taking one back is a revision too. Pure, and the same
// whatever order the revisions came in.
import type { Session } from "../sessions/sessions";
import { applyCorrection } from "./corrections";
import { byId, deviceIn, exportId, fullId, heldAs, isMade, mayBeMarked } from "./ids";
import type { Correction } from "./records";

/**
 * Sets when a session was played and for how long.
 * @since 0.3.0
 */
export interface TimesChange {
  readonly kind: "times";
  /** The session's id. */
  readonly session: string;
  /** When it started, in ms since the epoch; as it was when left out. */
  readonly start?: number;
  /** When it ended, in ms since the epoch; as it was when left out. */
  readonly end?: number;
  /** The time played, in ms. */
  readonly activeMs: number;
}

/**
 * A session nobody captured.
 * @since 0.3.0
 */
export interface AddChange {
  readonly kind: "add";
  /** The game's app id. */
  readonly appId: number;
  /** The game's name, when known. */
  readonly name?: string;
  /** The account it was played on, when known. */
  readonly account?: string;
  /** When it started, in ms since the epoch. */
  readonly start: number;
  /** When it ended, in ms since the epoch. */
  readonly end: number;
  /** The time played, in ms. */
  readonly activeMs: number;
}

/**
 * Brings excluded sessions back, whatever excluded them.
 * @since 0.3.0
 */
export interface IncludeChange {
  readonly kind: "include";
  /** The sessions' ids. */
  readonly sessions: readonly string[];
}

/**
 * Takes sessions out of everything that counts play.
 * @since 0.3.0
 */
export interface ExcludeChange {
  readonly kind: "exclude";
  /** The sessions' ids. */
  readonly sessions: readonly string[];
}

/**
 * Makes two sessions of one.
 * @since 0.3.0
 */
export interface SplitChange {
  readonly kind: "split";
  /** The session's id. */
  readonly session: string;
  /** Where the second one starts, in ms since the epoch. */
  readonly cut: number;
}

/**
 * Makes one session of several of the same game, account and device. The time between them does
 * not become play.
 * @since 0.3.0
 */
export interface JoinChange {
  readonly kind: "join";
  /** The sessions' ids. */
  readonly sessions: readonly string[];
}

/**
 * Gives sessions to another game, another account or both.
 * @since 0.3.0
 */
export interface MoveChange {
  readonly kind: "move";
  /** The sessions' ids. */
  readonly sessions: readonly string[];
  /** The game's app id; the same game when left out. */
  readonly appId?: number;
  /** The game's name, when known. */
  readonly name?: string;
  /** The account's id, null for none; the same account when left out. */
  readonly account?: string | null;
}

/**
 * Takes a revision back, an undo included.
 * @since 0.3.0
 */
export interface UndoChange {
  readonly kind: "undo";
  /** The revision's id. */
  readonly revision: string;
}

/**
 * Something the user does to closed sessions.
 * @since 0.3.0
 */
export type SessionChange =
  | TimesChange
  | AddChange
  | ExcludeChange
  | IncludeChange
  | SplitChange
  | JoinChange
  | MoveChange
  | UndoChange;

/** What every revision says besides its change. */
export interface RevisionStamp {
  /** `<device>/r<number>`, the number rising on each device. */
  readonly id: string;
  /** When it was made, in ms since the epoch; always after the ones it was made over. */
  readonly at: number;
  /** The last revisions of its sessions when it was made; absent for none. */
  readonly over?: readonly string[];
}

/**
 * A change as the history keeps it, never rewritten. It names sessions as `<device>/<id>`.
 * @since 0.3.0
 */
export type Revision = SessionChange & RevisionStamp;

type Effect = Exclude<Revision, UndoChange>;
type Of<K extends SessionChange["kind"]> = Extract<Revision, { readonly kind: K }>;

const byClock = (a: RevisionStamp, b: RevisionStamp) => a.at - b.at || byId(a.id, b.id);

/** The sessions a change names. */
export function sessionsOf(change: SessionChange): readonly string[] {
  if ("session" in change) return [change.session];
  return "sessions" in change ? change.sessions : [];
}

/** The change under full ids, its sessions once each. */
export function fullChange(change: SessionChange, own: string): SessionChange {
  if ("session" in change) return { ...change, session: fullId(change.session, own) };
  if (!("sessions" in change)) return change;
  return { ...change, sessions: [...new Set(change.sessions.map((id) => fullId(id, own)))] };
}

/** Both lists, one entry an id, in the order they were made. */
export const joinRevisions = (a: readonly Revision[], b: readonly Revision[]): Revision[] =>
  [...new Map([...b, ...a].map((r) => [r.id, r])).values()].sort(byClock);

/** The ids of the revisions another took back, given in the order they were made. Read from the
 *  last one back, so of two undos that name each other the last holds. */
function undoneIn(inOrder: readonly Revision[]): ReadonlySet<string> {
  const undone = new Set<string>();
  for (const each of [...inOrder].reverse())
    if (each.kind === "undo" && !undone.has(each.id)) undone.add(each.revision);
  return undone;
}

/** The revisions no other took back, in the order they were made. */
export function inForce(revisions: readonly Revision[]): Effect[] {
  const inOrder = joinRevisions(revisions, []);
  const undone = undoneIn(inOrder);
  return inOrder.filter((r): r is Effect => r.kind !== "undo" && !undone.has(r.id));
}

/** Whether a revision is there and nothing took it back. */
export function isStanding(id: string, revisions: readonly Revision[]): boolean {
  const inOrder = joinRevisions(revisions, []);
  return inOrder.some((r) => r.id === id) && !undoneIn(inOrder).has(id);
}

/** The revisions without the undos of nothing made before them: of itself, of a later one, or of
 *  two that name each other. An undo is always made after what it takes back. */
export function withoutLooseUndos(revisions: readonly Revision[]): Revision[] {
  const before = new Set<string>();
  return joinRevisions(revisions, []).filter((r) => {
    if (r.kind === "undo" && !before.has(r.revision)) return false;
    before.add(r.id);
    return true;
  });
}

/** The name of a session a revision made: under the device it was played on, with the device
 *  that made the revision when it is another. */
function madeId(revision: RevisionStamp, device: string, part = ""): string {
  const [by, name] = [deviceIn(revision.id), revision.id.slice(33)];
  return `${device}/${name}${part}${by === device ? "" : `~${by}`}`;
}

export { isMade };

/** Sessions that read together: the observed and added ones they come from, and what they became. */
export interface Unit {
  /** Full ids of the observed and the added sessions. */
  readonly roots: readonly string[];
  readonly sessions: readonly Session[];
  readonly excluded: readonly Session[];
  /** Whether it reads other than as observed. */
  readonly changed: boolean;
  /** The last end of what it is now. */
  readonly end: number;
}

interface Item {
  readonly session: Session;
  readonly roots: readonly string[];
  /** The exclusion in force. */
  readonly out?: string;
}

const deviceOf = (s: Session, own: string) => s.device ?? own;

const share = (ms: number, part: number) => Math.round(ms * part);

/** A time in two, the first of them `part` of it. */
const cutIn = (ms: number, part: number) => [share(ms, part), ms - share(ms, part)] as const;

function correctedIn({ corrected }: Session, part: number, second: 0 | 1) {
  if (!corrected) return {};
  const uncertainMs = cutIn(corrected.uncertainMs ?? 0, part)[second];
  const observedMs = cutIn(corrected.observedMs, part)[second];
  return {
    corrected: { observedMs, at: corrected.at, ...(uncertainMs > 0 && { uncertainMs }) },
  };
}

/** The two sessions a cut makes. The history does not say when in a session its time was played,
 *  so each gets its share of the hours, and the two add up to the one. */
export function cutSession(s: Session, cut: number): readonly [Session, Session] {
  const part = (cut - s.start) / (s.end - s.start);
  const { battery: _unknown, stretches: _whole, corrected: _shared, noInputMs, ...rest } = s;
  const piece = (second: 0 | 1) => ({
    ...rest,
    activeMs: cutIn(s.activeMs, part)[second],
    idleMs: cutIn(s.idleMs, part)[second],
    ...noInputOf(cutIn(noInputMs ?? 0, part)[second]),
    uncertainMs: cutIn(s.uncertainMs, part)[second],
    ...correctedIn(s, part, second),
  });
  return [
    { ...piece(0), end: cut, endReason: "stop" },
    { ...piece(1), start: cut, interruptions: 0, restarts: 0, resumed: false },
  ];
}

const total = (sessions: readonly Session[], read: (s: Session) => number) =>
  sessions.reduce((sum, s) => sum + read(s), 0);

const noInputOf = (ms: number) => (ms > 0 ? { noInputMs: ms } : {});

function correctedOver(sessions: readonly Session[]) {
  const set = sessions.flatMap((s) => s.corrected ?? []);
  if (set.length === 0) return {};
  const observedMs = total(sessions, (s) => s.corrected?.observedMs ?? s.activeMs);
  const uncertainMs = total(sessions, (s) => s.corrected?.uncertainMs ?? s.uncertainMs);
  const at = Math.max(...set.map((c) => c.at));
  return { corrected: { observedMs, at, ...(uncertainMs > 0 && { uncertainMs }) } };
}

/** The sessions as one, oldest first. What was read of each battery says nothing of the whole. */
function joinSessions(sessions: readonly Session[]): Session {
  const [first, last] = [sessions[0], sessions[sessions.length - 1]];
  const {
    battery: _unknown,
    stretches: _each,
    corrected: _summed,
    noInputMs: _one,
    ...rest
  } = first;
  return {
    ...rest,
    end: Math.max(...sessions.map((s) => s.end)),
    activeMs: total(sessions, (s) => s.activeMs),
    idleMs: total(sessions, (s) => s.idleMs),
    ...noInputOf(total(sessions, (s) => s.noInputMs ?? 0)),
    uncertainMs: total(sessions, (s) => s.uncertainMs),
    interruptions: total(sessions, (s) => s.interruptions),
    restarts: total(sessions, (s) => s.restarts),
    endReason: last.endReason,
    flags: Object.assign({}, ...sessions.map((s) => s.flags)),
    ...correctedOver(sessions),
    lastSeq: last.lastSeq,
  };
}

function addedSession(r: Of<"add">, own: string): Session {
  return {
    ...heldAs(madeId(r, deviceIn(r.id)), own),
    appId: r.appId,
    ...(r.name !== undefined && { name: r.name }),
    ...(r.account !== undefined && { account: r.account }),
    start: r.start,
    end: r.end,
    activeMs: r.activeMs,
    idleMs: 0,
    uncertainMs: 0,
    interruptions: 0,
    restarts: 0,
    resumed: false,
    endReason: "stop",
    flags: {},
    corrected: { observedMs: 0, at: r.at },
    firstSeq: 0,
    lastSeq: 0,
    originSeq: 0,
  };
}

const marked = (s: Session, by: string): Session => ({ ...s, revised: [...(s.revised ?? []), by] });

/** The session with its times set: with new hours, no mark and no stretch of the old ones holds. */
function timedSession(s: Session, r: Of<"times">): Session {
  const set = applyCorrection(s, { sessionId: s.id, activeMs: r.activeMs, at: r.at });
  if (r.start === undefined && r.end === undefined) return set;
  const [start, end] = [r.start ?? s.start, r.end ?? s.end];
  const idleMs = Math.max(0, Math.min(s.idleMs, end - start - r.activeMs));
  const { stretches: _old, ...rest } = set;
  return { ...rest, start, end, idleMs, flags: {} };
}

const known = <T extends object>(fields: T) =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined && value !== null),
  ) as Partial<T>;

function movedSession(s: Session, r: Of<"move">): Session {
  const { name, account, ...rest } = s;
  const called = r.appId === undefined ? name : r.name;
  const whose = r.account === undefined ? account : r.account;
  return {
    ...rest,
    appId: r.appId ?? s.appId,
    ...(known({ name: called, account: whose }) as Pick<Session, "name" | "account">),
  };
}

/** The sessions revisions name, by full id, as each revision leaves them. */
class Pool {
  private readonly items = new Map<string, Item>();

  constructor(private readonly own: string) {}

  put(session: Session, roots: readonly string[]): void {
    this.items.set(exportId(session, this.own), { session, roots });
  }

  /** A later change to an excluded session brings it back: the last one made is in force. */
  private change(ids: readonly string[], to: (s: Session) => Session): void {
    for (const id of ids) {
      const item = this.items.get(id);
      if (item) this.items.set(id, { session: to(item.session), roots: item.roots });
    }
  }

  private mark(ids: readonly string[], out: string | undefined): void {
    for (const id of ids) {
      const item = this.items.get(id);
      if (item) this.items.set(id, { ...item, out });
    }
  }

  private split(r: Of<"split">): void {
    const item = this.items.get(r.session);
    if (!item || r.cut <= item.session.start || r.cut >= item.session.end) return;
    this.items.delete(r.session);
    const device = deviceOf(item.session, this.own);
    for (const [at, piece] of cutSession(item.session, r.cut).entries()) {
      const id = madeId(r, device, `.${at + 1}`);
      this.put(marked({ ...piece, ...heldAs(id, this.own) }, r.id), item.roots);
    }
  }

  private join(r: Of<"join">): void {
    const items = r.sessions.flatMap((id) => this.items.get(id) ?? []);
    if (items.length < r.sessions.length || items.length === 0) return;
    for (const id of r.sessions) this.items.delete(id);
    const sessions = items.map((item) => item.session).sort((a, b) => a.start - b.start);
    const revised = [...new Set(sessions.flatMap((s) => s.revised ?? []))];
    const id = madeId(r, deviceOf(sessions[0], this.own));
    const joined = { ...joinSessions(sessions), ...heldAs(id, this.own), revised };
    this.put(marked(joined, r.id), [...new Set(items.flatMap((item) => item.roots))]);
  }

  private add(r: Of<"add">): void {
    const session = marked(addedSession(r, this.own), r.id);
    this.put(session, [exportId(session, this.own)]);
  }

  private readonly steps: { readonly [K in Effect["kind"]]: (r: Of<K>) => void } = {
    times: (r) =>
      this.change([r.session], (s) =>
        r.id ? marked(timedSession(s, r), r.id) : timedSession(s, r),
      ),
    add: (r) => this.add(r),
    exclude: (r) => this.mark(r.sessions, r.id),
    include: (r) => this.mark(r.sessions, undefined),
    split: (r) => this.split(r),
    join: (r) => this.join(r),
    move: (r) => this.change(r.sessions, (s) => marked(movedSession(s, r), r.id)),
  };

  apply(r: Effect): void {
    (this.steps[r.kind] as (r: Effect) => void)(r);
  }

  list(): Item[] {
    return [...this.items.values()];
  }
}

interface Group {
  readonly items: readonly Item[];
  readonly roots: ReadonlySet<string>;
}

/** Items by the sessions they come from: two that share one are of the same group. */
function groupsOf(items: readonly Item[]): Group[] {
  const byRoot = new Map<string, Group>();
  for (const item of items) {
    const met = [...new Set(item.roots.flatMap((root) => byRoot.get(root) ?? []))];
    const roots = new Set([...item.roots, ...met.flatMap((g) => [...g.roots])]);
    const group = { items: [...met.flatMap((g) => g.items), item], roots };
    for (const root of roots) byRoot.set(root, group);
  }
  return [...new Set(byRoot.values())];
}

const lastEnd = (sessions: readonly Session[]) => sessions.reduce((n, s) => Math.max(n, s.end), 0);

function unitOf({ items, roots }: Group): Unit {
  const sessions = items.filter((i) => !i.out).map((i) => i.session);
  const excluded = items.flatMap((i) => (i.out ? marked(i.session, i.out) : []));
  return {
    roots: [...roots],
    sessions,
    excluded,
    changed: excluded.length > 0 || sessions.some((s) => s.revised !== undefined),
    end: lastEnd(sessions.length > 0 ? sessions : excluded),
  };
}

/** An added session taken back: nothing to see, but its id is not to come back later. */
const takenBack = (r: Of<"add">): Unit => ({
  roots: [madeId(r, deviceIn(r.id))],
  sessions: [],
  excluded: [],
  changed: true,
  end: r.end,
});

/** The ids a revision gives, for the sessions it makes. */
function madeBy(r: Revision): string[] {
  if (r.kind === "add") return [madeId(r, deviceIn(r.id))];
  if (r.kind === "join") return [madeId(r, deviceIn(r.sessions[0]))];
  return r.kind === "split" ? [1, 2].map((n) => madeId(r, deviceIn(r.session), `.${n}`)) : [];
}

/** The full ids of the sessions the revisions made. */
export const madeSessions = (revisions: readonly Revision[]) => revisions.flatMap(madeBy);

/** The full ids of the sessions a cut or a join took the place of, by each one it made. */
export const madeFrom = (revisions: readonly Revision[]): ReadonlyMap<string, readonly string[]> =>
  new Map(
    revisions
      .filter(({ kind }) => kind === "split" || kind === "join")
      .flatMap((r) => madeBy(r).map((id) => [id, sessionsOf(r)] as const)),
  );

const asStep = (c: Correction, own: string): Of<"times"> => ({
  kind: "times",
  id: "",
  at: c.at,
  session: fullId(c.sessionId, own),
  activeMs: c.activeMs,
});

export interface Observed {
  readonly sessions: readonly Session[];
  readonly corrections: readonly Correction[];
  readonly revisions: readonly Revision[];
}

/** The observed sessions no revision names, one to a unit, and the rest as the revisions in force
 *  and the corrections leave them, one after another in the order they were made. */
export function unitsOf({ sessions, corrections, revisions }: Observed, own: string): Unit[] {
  const byId = new Map(corrections.map((c) => [c.sessionId, c]));
  const plain = (s: Session): Unit => ({
    roots: [exportId(s, own)],
    sessions: [applyCorrection(s, byId.get(s.id))],
    excluded: [],
    changed: false,
    end: s.end,
  });
  if (revisions.length === 0) return sessions.map(plain);
  const named = new Set(revisions.flatMap((r) => [...sessionsOf(r), ...madeBy(r)]));
  const isNamed = (s: Session) => named.has(exportId(s, own));
  const effects = inForce(revisions);
  const steps = [...effects, ...corrections.map((c) => asStep(c, own))].sort(byClock);
  const pool = new Pool(own);
  for (const s of sessions.filter(isNamed)) pool.put(s, [exportId(s, own)]);
  for (const step of steps) pool.apply(step);
  const held = new Set(effects.map((r) => r.id));
  const undone = revisions.filter((r): r is Of<"add"> => r.kind === "add" && !held.has(r.id));
  return [
    ...sessions.filter((s) => !isNamed(s)).map(plain),
    ...groupsOf(pool.list()).map(unitOf),
    ...undone.map(takenBack),
  ].sort((a, b) => a.end - b.end);
}

/** Whether a revision still has something to act on. An exclusion or a move stands for each of
 *  its sessions by itself; the others need all of theirs. */
function hasTarget(r: Revision, known: ReadonlySet<string>, kept: ReadonlySet<string>): boolean {
  if (r.kind === "undo") return kept.has(r.revision);
  const ids = sessionsOf(r);
  if (r.kind === "times" || r.kind === "split" || r.kind === "join")
    return ids.every((id) => known.has(id));
  return r.kind === "add" || ids.some((id) => known.has(id));
}

/** A revision of several sessions without the ones never to come back: it goes on for the
 *  others, and says nothing of those. */
function withoutRetired(r: Revision, isRetired: (id: string) => boolean): Revision {
  if (!("sessions" in r) || r.kind === "join") return r;
  const sessions = r.sessions.filter((id) => !isRetired(id));
  return sessions.length === r.sessions.length ? r : { ...r, sessions };
}

/** The revisions that still act on something, given the full ids of the observed sessions kept
 *  and the marks of the ones never to come back. */
export function livingRevisions(
  revisions: readonly Revision[],
  observed: Iterable<string>,
  retired: ReadonlySet<string>,
): Revision[] {
  const known = new Set(observed);
  const kept = new Set<string>();
  const mayBe = mayBeMarked(retired);
  const isRetired = (id: string) => !known.has(id) && mayBe(id);
  const told = joinRevisions(revisions, []).map((r) => withoutRetired(r, isRetired));
  return told.filter((r) => {
    const made = madeBy(r);
    if (made.some((id) => retired.has(id)) || !hasTarget(r, known, kept)) return false;
    kept.add(r.id);
    for (const id of made) known.add(id);
    return true;
  });
}
