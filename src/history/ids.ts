// How a session is named outside its own device: `<device>/<id>`. Its own device leaves its own
// name out; every other keeps it.
import type { Session } from "../sessions/sessions";

const NAMED = /^[0-9a-f]{32}\//;

/** The id under a device's name, whichever way it came. */
export const fullId = (id: string, own: string) => (NAMED.test(id) ? id : `${own}/${id}`);

/** How every device names a session. */
export const exportId = (s: Pick<Session, "id" | "device">, own: string) =>
  s.device ? s.id : fullId(s.id, own);

/** The device a full id names. */
export const deviceIn = (id: string) => id.slice(0, 32);

/** The order a device gave two ids made at once: by their numbers, as text `r9` would come after
 *  `r10`; of two devices, by the device. */
export function byId(a: string, b: string): number {
  const [here, there] = [deviceIn(a), deviceIn(b)];
  if (here !== there) return here < there ? -1 : 1;
  return Number(a.slice(34)) - Number(b.slice(34));
}

/** True for the id of a session a revision made. */
export const isMade = (id: string) => /(^|\/)r\d+(\.[12])?(~[0-9a-f]{32})?$/.test(id);

/** A 32-bit FNV-1a hash of a text, from a starting value. */
function hash(text: string, from: number): number {
  let h = from;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const hex = (n: number) => n.toString(16).padStart(8, "0");

/** The number of a captured session's id, `<game>@<number>`, or null for any other id. */
export function numberOf(id: string): number | null {
  const captured = /^(?:[0-9a-f]{32}\/)?\d+@(\d{1,12})$/.exec(id);
  return captured && Number(captured[1]);
}

type Named = Pick<Session, "id" | "device" | "resumed" | "originSeq" | "play">;

/** The number of the start of the play a captured session is a part of; undefined for a part that
 *  came in a file with no word of it. */
export function playOf(s: Named): number | undefined {
  if (s.play !== undefined) return s.play;
  if (!s.resumed) return numberOf(s.id) ?? undefined;
  return s.originSeq > 0 ? playAt(s.originSeq) : undefined;
}

// A start written again later in the log is numbered between two events, and the fraction holds the
// number it was told with: a version that knows no `play` keeps that much of it.
const PLAYS = 2 ** 26;

/** The number of a start of play `play` written again right after event `seq`. */
export const againAfter = (seq: number, play: number) => Math.floor(seq) + play / PLAYS;

const playAt = (seq: number) => (Number.isInteger(seq) ? seq : (seq % 1) * PLAYS);

/** An id that is not a captured session's may say a game or an hour, so only a digest of it
 *  stays, but for a made session's. */
function markName(name: string): string {
  if (/^[@#]/.test(name) || isMade(name)) return name;
  const number = numberOf(name);
  if (number !== null) return `@${number}`;
  return `#${hex(hash(name, 0x811c9dc5))}${hex(hash(name, 0x9747b28c))}`;
}

/** The mark of a session told by its full id alone. A mark is its own mark. */
export const markOf = (id: string) => `${deviceIn(id)}/${markName(id.slice(33))}`;

/**
 * What stays of a session that is not to come back: enough to know the session again, and
 * nothing of its game. A captured session's is `@<number>`, and `@<number>.<play>` for a part of a
 * play that a sleep split, since other games may have woken with the same number.
 */
export function sessionMark(s: Named, own: string): string {
  const mark = markOf(exportId(s, own));
  const [number, play] = [numberOf(s.id), playOf(s)];
  return number === null || play === number ? mark : `${mark}.${play ?? "?"}`;
}

/** The number an id or a mark holds and the device that gave it, or null for none: a captured
 *  session's is its device's, a made session's is of the device that made the revision. */
export function givenIn(id: string): readonly [device: string, number: number] | null {
  const made = /^([0-9a-f]{32})\/r(\d{1,12})(?:\.[12])?(?:~([0-9a-f]{32}))?$/.exec(id);
  if (made) return [made[3] ?? made[1], Number(made[2])];
  const captured = /^([0-9a-f]{32})\/\d*@(\d{1,12})(?:\.[\d?]+)?$/.exec(id);
  return captured && [captured[1], Number(captured[2])];
}

/** An id or a mark without what tells two parts of one waking apart: `<device>/@<number>`. */
const wakingOf = (id: string) => markOf(id).replace(/(\/@\d+)\.[\d?]+$/, "$1");

const isUntoldPart = (s: Named) => numberOf(s.id) !== null && playOf(s) === undefined;

/** Whether marks stand for a session held here. Never for a part no word of its play came with:
 *  another game may have woken with its number, and a session held is not let go of in doubt. */
export const isMarked = (s: Named, marks: ReadonlySet<string>, own: string) =>
  !isUntoldPart(s) && marks.has(sessionMark(s, own));

/** Adds a session's mark to `marks`; two parts with no word of their plays leave two. */
export function addMark(marks: Set<string>, s: Named, own: string): void {
  let mark = sessionMark(s, own);
  while (isUntoldPart(s) && marks.has(mark)) mark += "?";
  marks.add(mark);
}

/** Whether ids and marks together have a session of another source or a made one, by its id or by
 *  its mark. */
export const hasSession = (known: ReadonlySet<string>, id: string) =>
  known.has(id) || known.has(markOf(id));

/** Tells whether marks may stand for an id nothing else is known of: one of its number does. */
export function mayBeMarked(marks: ReadonlySet<string>): (id: string) => boolean {
  const wakings = new Set([...marks].map(wakingOf));
  return (id) => marks.has(id) || wakings.has(wakingOf(id));
}

/**
 * The sessions of a file that marks stand for. One with no word of its play, as earlier versions
 * write them, is only when the others of its number are held, or are gone too: where two could be
 * the one, both come in.
 */
export function markedIn(
  sessions: readonly Session[],
  marks: ReadonlySet<string>,
  isHeld: (id: string) => boolean,
): ReadonlySet<Session> {
  const told = sessions.filter((s) => isMarked(s, marks, ""));
  const parts = groupBy([...marks].filter(isPartMark), wakingOf);
  const untold = groupBy(sessions.filter(isUntoldPart), (s) => wakingOf(s.id));
  const clear = [...untold].flatMap(([waking, list]) => {
    const left = list.filter((s) => !isHeld(s.id));
    return left.length <= (parts.get(waking)?.length ?? 0) ? left : [];
  });
  return new Set([...told, ...clear]);
}

const isPartMark = (mark: string) => /\/@\d+\./.test(mark);

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
}

/** A full id as this device's history holds it, with the device when it is another. */
export const heldAs = (id: string, own: string): Pick<Session, "id" | "device"> =>
  deviceIn(id) === own ? { id: id.slice(33) } : { id, device: deviceIn(id) };
