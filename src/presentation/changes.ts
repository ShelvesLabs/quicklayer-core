// The changes the user made to sessions, as a list reads them: what each was made on, whether it
// still stands and which games it is about.
import { exportId } from "../history/ids";
import { inForce, madeSessions, sessionsOf } from "../history/revisions";
import type { Revision, Session, UndoChange } from "../index";
import type { ShownHistory } from "./stats-reader";

type Effect = Exclude<Revision, UndoChange>;
type Of<K extends Effect["kind"]> = Extract<Effect, { readonly kind: K }>;

/** What a list says of a session. */
export type Listed = Pick<Session, "appId" | "name" | "start" | "end" | "activeMs">;

/** A game as a session names it. */
export type Game = Pick<Session, "appId" | "name">;

/** One change the user made. */
export interface Change {
  readonly revision: Effect;
  /** False once another change took it back. */
  readonly standing: boolean;
  /** The sessions it was made on, as they read now; a session taken back as it was written. */
  readonly sessions: readonly Listed[];
  /** The time played a correction found, where the history still says. */
  readonly before?: number;
  /** The game the sessions were of before they moved, where the history still says. */
  readonly from?: Game;
}

/** A history's sessions and revisions, each found without reading the others. */
interface Ground {
  /** The sessions of now, excluded ones too, by the revisions that made them what they are. */
  readonly marked: ReadonlyMap<string, readonly Session[]>;
  /** The same sessions by full id. */
  readonly now: ReadonlyMap<string, Session>;
  /** The sessions as observed, by full id. */
  readonly observed: ReadonlyMap<string, Session>;
  /** The sessions the user wrote, by the full id each was given. */
  readonly written: ReadonlyMap<string, Of<"add">>;
  /** The revisions nothing took back, by id. */
  readonly standing: ReadonlyMap<string, Effect>;
}

const isEffect = (r: Revision): r is Effect => r.kind !== "undo";

function byMark(sessions: readonly Session[]): Map<string, Session[]> {
  const marked = new Map<string, Session[]>();
  for (const session of sessions)
    for (const id of session.revised ?? []) marked.set(id, [...(marked.get(id) ?? []), session]);
  return marked;
}

function groundOf(history: ShownHistory): Ground {
  const { revisions = [], excluded = [], observed = [] } = history.revised ?? {};
  const now = [...history.sessions, ...excluded];
  const byId = (list: readonly Session[]) =>
    new Map(list.map((s) => [exportId(s, history.device), s]));
  const added = revisions.filter((r): r is Of<"add"> => r.kind === "add");
  return {
    marked: byMark(now),
    now: byId(now),
    observed: byId(observed),
    written: new Map(added.map((r) => [madeSessions([r])[0], r])),
    standing: new Map(inForce(revisions).map((r) => [r.id, r])),
  };
}

const namedIn = (r: Effect, sessions: ReadonlyMap<string, Session>) =>
  sessionsOf(r).flatMap((id) => sessions.get(id) ?? []);

/** A revision in force marks what it made; one taken back names the sessions it was made on. */
function sessionsOn(r: Effect, ground: Ground): readonly Listed[] {
  const marked = ground.marked.get(r.id) ?? [];
  if (marked.length > 0) return marked;
  const named = namedIn(r, ground.now);
  if (named.length > 0) return named;
  return r.kind === "add" ? [r] : namedIn(r, ground.observed);
}

/** The last time set before a correction, then what the session was written or observed with. */
function timeBefore(r: Of<"times">, ground: Ground): number | undefined {
  const earlier = [...ground.standing.values()].filter(
    (o): o is Of<"times"> => o.kind === "times" && o.session === r.session && o.at < r.at,
  );
  const first = ground.written.get(r.session) ?? ground.observed.get(r.session);
  return (earlier.at(-1) ?? first)?.activeMs;
}

function changeOf(r: Effect, ground: Ground): Change {
  const told = {
    revision: r,
    standing: ground.standing.has(r.id),
    sessions: sessionsOn(r, ground),
  };
  if (r.kind === "times") return { ...told, before: timeBefore(r, ground) };
  return r.kind === "move" ? { ...told, from: namedIn(r, ground.observed)[0] } : told;
}

/** The games a change is about: its sessions', and both ends of a move. */
function gamesOf({ revision, sessions, from }: Change): number[] {
  const given = "appId" in revision ? [revision.appId] : [];
  return [...sessions.map((s) => s.appId), ...given, from?.appId].filter((id) => id !== undefined);
}

/**
 * Every change the history still has something to show of, the newest first; with `game`, only
 * the ones about that game.
 */
export function changesIn(history: ShownHistory, game?: number): Change[] {
  const ground = groundOf(history);
  return (history.revised?.revisions ?? [])
    .filter(isEffect)
    .map((r) => changeOf(r, ground))
    .filter((c) => c.sessions.length > 0 && (game === undefined || gamesOf(c).includes(game)))
    .sort((a, b) => b.revision.at - a.revision.at);
}
