// The states the user gives to games and the notes written on games and sessions. Each change is a
// record with its own id and time, and of each subject the newest holds. What was cleared stays as
// an empty record, so an older file never brings it back.
import { isAppId, isHexId } from "../sessions/events";
import { byId, fullId, heldAs } from "./ids";
import { isObject } from "./records";

/**
 * Where a game stands for the user: being played, finished, set aside or wanted.
 * @since 0.3.0
 */
export type GameState = "playing" | "finished" | "paused" | "wanted";

/**
 * The states a game may be given, in the order they are offered.
 * @since 0.3.0
 */
export const GAME_STATES: readonly GameState[] = ["playing", "finished", "paused", "wanted"];

/**
 * The most characters a note holds.
 * @since 0.3.0
 */
export const MAX_NOTE_LENGTH = 500;

/** The part of the history's room the states and the notes may take. */
const SHARE = 0.25;

/**
 * The state a game has.
 * @since 0.3.0
 */
export interface GameStateNote {
  /** The game's app id. */
  readonly appId: number;
  /** The account it is of; absent for none. */
  readonly account?: string;
  readonly state: GameState;
  /** When it was given, in ms since the epoch. */
  readonly at: number;
}

/**
 * The note written on a game.
 * @since 0.3.0
 */
export interface GameNote {
  /** The game's app id. */
  readonly appId: number;
  /** The account it is of; absent for none. */
  readonly account?: string;
  readonly text: string;
  /** When it was written, in ms since the epoch. */
  readonly at: number;
}

/**
 * The note written on a session.
 * @since 0.3.0
 */
export interface SessionNote {
  /** The session's id, as the view's sessions have it. */
  readonly session: string;
  readonly text: string;
  /** When it was written, in ms since the epoch. */
  readonly at: number;
}

/**
 * What a note is written on: a game, of an account or of none, or a session.
 * @since 0.3.0
 */
export type NoteSubject =
  | { readonly appId: number; readonly account?: string }
  | { readonly session: string };

interface Whose {
  readonly appId: number;
  readonly account?: string;
}

/** What a record says of its subject; a null state and an empty text say it was cleared. */
export type NoteChange =
  | (Whose & { readonly kind: "state"; readonly state: GameState | null })
  | (Whose & { readonly kind: "game-note"; readonly text: string })
  | { readonly kind: "session-note"; readonly session: string; readonly text: string };

/**
 * A state or a note as the history keeps it, never rewritten: `id` is `<device>/r<number>`, of
 * the numbers the revisions take, and `at` is always after the record it took the place of. A
 * session is named as `<device>/<id>`.
 * @since 0.3.0
 */
export type NoteRecord = NoteChange & { readonly id: string; readonly at: number };

type StateRecord = Extract<NoteRecord, { readonly kind: "state" }>;
type SessionRecord = Extract<NoteRecord, { readonly kind: "session-note" }>;

/**
 * The states and the notes that hold, for a view to show.
 * @since 0.3.0
 */
export interface NotesView {
  /** The games with a state. */
  readonly states: readonly GameStateNote[];
  /** The games with a note. */
  readonly games: readonly GameNote[];
  /** The sessions of the view with a note. The parts of a split session show its note, and a
   *  joined one the notes of the sessions in it, a line each, until they are given their own. */
  readonly sessions: readonly SessionNote[];
  /** Every record kept, the cleared ones included, as a file and a backup carry them. */
  readonly records: readonly NoteRecord[];
}

/** The order records were made in: by their time, and of two made at once by their ids. */
const byClock = (a: NoteRecord, b: NoteRecord) => a.at - b.at || byId(a.id, b.id);

const subjectOf = (r: NoteChange) =>
  r.kind === "session-note"
    ? `${r.kind}/${r.session}`
    : `${r.kind}/${r.appId}/${r.account ?? "none"}`;

/** The state or the text of a record; null when it was cleared or there is none. */
function said(r: NoteChange | undefined): string | null {
  if (r === undefined) return null;
  return (r.kind === "state" ? r.state : r.text) || null;
}

/** The newest record of each subject, in the order they were made. */
export function newestNotes(records: readonly NoteRecord[]): NoteRecord[] {
  const newest = new Map<string, NoteRecord>();
  for (const record of [...records].sort(byClock)) newest.set(subjectOf(record), record);
  return [...newest.values()].sort(byClock);
}

const heldOf = (records: readonly NoteRecord[], change: NoteChange) =>
  records.find((r) => subjectOf(r) === subjectOf(change));

/** The records made later than the ones held of the same subjects. */
export function newerNotes(
  brought: readonly NoteRecord[],
  held: readonly NoteRecord[],
): NoteRecord[] {
  const here = new Map(held.map((r) => [subjectOf(r), r]));
  const isNewer = (r: NoteRecord, mine = here.get(subjectOf(r))) => !mine || byClock(r, mine) > 0;
  return newestNotes(brought).filter((r) => isNewer(r));
}

/** What sessions were made from, by full id. */
type Origins = ReadonlyMap<string, readonly string[]>;

/** The notes written on sessions, by full id. */
const onSessions = (records: readonly NoteRecord[]) =>
  new Map(records.flatMap((r) => (r.kind === "session-note" ? [[r.session, r] as const] : [])));

/** The notes a session shows: its own, or without one the notes of the sessions it was made from,
 *  each of them once. */
function showing(
  id: string,
  notes: ReturnType<typeof onSessions>,
  origins: Origins,
  seen = new Set<string>(),
): SessionRecord[] {
  if (seen.has(id)) return [];
  seen.add(id);
  const own = notes.get(id);
  if (own) return own.text ? [own] : [];
  return (origins.get(id) ?? []).flatMap((from) => showing(from, notes, origins, seen));
}

const textOf = (notes: readonly SessionRecord[]) => notes.map(({ text }) => text).join("\n");

/** Whether the records already say what a change does: none held and one cleared are the same. */
export function saysAlready(
  records: readonly NoteRecord[],
  change: NoteChange,
  origins: Origins,
): boolean {
  if (change.kind !== "session-note") return said(heldOf(records, change)) === said(change);
  return textOf(showing(change.session, onSessions(records), origins)) === change.text;
}

/** A change as the record made of it at `now`: after the one it takes the place of, whatever the
 *  clock says. */
export function recordOf(
  change: NoteChange,
  records: readonly NoteRecord[],
  id: string,
  now: number,
): NoteRecord {
  return { ...change, id, at: Math.max(now, (heldOf(records, change)?.at ?? -1) + 1) };
}

/** A note of a game or of a session as a change, the session under its full id. */
export function noteChange(of: NoteSubject, text: string, own: string): NoteChange {
  if ("session" in of) return { kind: "session-note", session: fullId(of.session, own), text };
  const { appId, account } = of;
  return { kind: "game-note", appId, ...(account !== undefined && { account }), text };
}

/** The records without the notes of sessions that have no name left. */
export const heldNotes = (records: readonly NoteRecord[], named: ReadonlySet<string>) =>
  records.filter((r) => r.kind !== "session-note" || named.has(r.session));

function bytesIn(records: readonly NoteRecord[]): number {
  const text = JSON.stringify(records);
  return typeof TextEncoder === "function" ? new TextEncoder().encode(text).length : text.length;
}

/** Whether `next` fits the share of `quotaBytes` the states and notes may take, so no play is
 *  folded for them. Past it, the ones `held` may still shrink. */
export const fitsShare = (
  next: readonly NoteRecord[],
  held: readonly NoteRecord[],
  quotaBytes: number,
) => bytesIn(next) <= Math.max(quotaBytes * SHARE, bytesIn(held));

/** How many of the records are states and how many are notes, each left out when there is none. */
export function countNotes(records: readonly NoteRecord[]): {
  readonly states?: number;
  readonly notes?: number;
} {
  const states = records.filter((r) => r.kind === "state").length;
  const notes = records.length - states;
  return { ...(states > 0 && { states }), ...(notes > 0 && { notes }) };
}

const whose = ({ appId, account }: Whose) => ({ appId, ...(account !== undefined && { account }) });

/** The notes of the sessions shown, by full id. */
function sessionNotes(
  records: readonly NoteRecord[],
  shown: ReadonlySet<string>,
  origins: Origins,
): SessionNote[] {
  const notes = onSessions(records);
  if (notes.size === 0) return [];
  const ids = [...new Set([...notes.keys(), ...origins.keys()])].filter((id) => shown.has(id));
  return ids.flatMap((session) => {
    const found = showing(session, notes, origins);
    const at = Math.max(...found.map((r) => r.at));
    return found.length > 0 ? [{ session, text: textOf(found), at }] : [];
  });
}

/** The records as a view shows them: what says something, the sessions under the names this
 *  device gives them and only the ones in `shown`, by full id. One made of others has their notes
 *  until it is given its own. */
export function notesView(
  records: readonly NoteRecord[],
  own: string,
  shown: ReadonlySet<string>,
  origins: Origins,
): NotesView {
  const told = records.filter((r) => said(r) !== null);
  const of = <K extends NoteRecord["kind"]>(kind: K) =>
    told.filter((r): r is Extract<NoteRecord, { readonly kind: K }> => r.kind === kind);
  return {
    states: of("state").map((r) => ({ ...whose(r), state: r.state as GameState, at: r.at })),
    games: of("game-note").map((r) => ({ ...whose(r), text: r.text, at: r.at })),
    sessions: sessionNotes(records, shown, origins).map(({ session, ...note }) => ({
      session: heldAs(session, own).id,
      ...note,
    })),
    records,
  };
}

type Check = (v: unknown) => boolean;
type Checks = Readonly<Record<string, Check>>;

const RECORD_ID = /^[0-9a-f]{32}\/r\d{1,12}$/;
const SESSION_ID = /^[0-9a-f]{32}\/./;
const MAX_ID = 300;
/** Nothing is written after it: a date past it is a damaged one. */
const LAST_INSTANT = Date.UTC(2100, 0, 1);

const isRecordId: Check = (v) => typeof v === "string" && RECORD_ID.test(v);
const isSessionId: Check = (v) => typeof v === "string" && SESSION_ID.test(v) && v.length <= MAX_ID;
const isInstant: Check = (v) =>
  Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) < LAST_INSTANT;
const isAccount: Check = (v) => v === undefined || isHexId(v);
const isState: Check = (v) => v === null || GAME_STATES.includes(v as GameState);
const isText: Check = (v) => typeof v === "string" && v.length <= MAX_NOTE_LENGTH;

const fits = (v: Record<string, unknown>, checks: Checks) =>
  Object.entries(checks).every(([field, check]) => check(v[field]));

const WHOSE: Checks = { appId: isAppId, account: isAccount };
const STAMP: Checks = { id: isRecordId, at: isInstant };
const KINDS: Readonly<Record<NoteRecord["kind"], Checks>> = {
  state: { ...WHOSE, state: isState },
  "game-note": { ...WHOSE, text: isText },
  "session-note": { session: isSessionId, text: isText },
};

/** True when `v` has the shape of a stored state or note. */
export function isNoteRecord(v: unknown): v is NoteRecord {
  if (!isObject(v) || typeof v.kind !== "string" || !Object.hasOwn(KINDS, v.kind)) return false;
  return fits(v, STAMP) && fits(v, KINDS[v.kind as NoteRecord["kind"]]);
}

/** The stored value read back: the entries that check, the newest of each subject. */
export const readNotes = (v: unknown): NoteRecord[] =>
  Array.isArray(v) ? newestNotes(v.filter(isNoteRecord)) : [];

/** The states among the records, the cleared ones too, as a history file carries them: the
 *  instant in UTC. A file carries no note. */
export const stateEntries = (records: readonly NoteRecord[]) =>
  records
    .filter((r): r is StateRecord => r.kind === "state")
    .map(({ kind: _state, at, ...rest }) => ({ ...rest, at: new Date(at).toISOString() }));

const readInstant = (v: unknown) =>
  typeof v === "string" && v.endsWith("Z") ? Date.parse(v) : Number.NaN;

/** A file's entry as a state, or null when a field does not check. */
export function readState(entry: unknown): NoteRecord | null {
  if (!isObject(entry)) return null;
  const { id, at, appId, account, state } = entry;
  const whom = account === undefined ? {} : { account };
  const read = { kind: "state", id, at: readInstant(at), appId, ...whom, state };
  return isNoteRecord(read) ? read : null;
}
