// The same play recorded by two editions, each under ids of its own: the records of one side stay,
// the ones that hold more of it. Both sides weigh them alike, so each ends with the same ones.
import type { Session } from "../sessions/sessions";
import { MINUTE } from "../shared/time";
import { deviceIn, exportId } from "./ids";
import type { ExportFile, ImportedSession } from "./import";
import type { NoteRecord } from "./notes";
import { cutSession, inForce, type Revision, sessionsOf } from "./revisions";
import { fromOn } from "./standing";
import type { HistoryView } from "./store";
import { seconds } from "./units";

type Held = Pick<HistoryView, "sessions" | "open" | "device" | "revised" | "notes">;

/** A session of either side, under its full id. */
interface Play {
  readonly id: string;
  readonly session: Session;
  readonly observedMs: number;
  /** The user set its time, or made something else of it. */
  readonly touched: boolean;
}

/** Sessions held here that leave their place to others, by their full ids. */
export interface GivenPlace {
  readonly from: readonly string[];
  readonly to: readonly string[];
}

const shared = (a: Session, b: Session) => Math.min(a.end, b.end) - Math.max(a.start, b.start);
const length = (s: Session) => s.end - s.start;

/** Whether two editions tell of some of the same minutes; what one device recorded never meets. */
const meets = (a: Play, b: Play) =>
  a.session.appId === b.session.appId &&
  a.session.origin === b.session.origin &&
  deviceIn(a.id) !== deviceIn(b.id) &&
  shared(a.session, b.session) > 0;

const isMostly = (a: Session, b: Session) => shared(a, b) > Math.min(length(a), length(b)) / 2;

/** The editions tell an instant apart by less than this. */
const CLOSE_MS = MINUTE;

/** Whether one tells of everything the other does, but for what the editions differ by. */
const isWithin = (a: Session, b: Session) =>
  b.start - a.start < CLOSE_MS && a.end - b.end < CLOSE_MS;

/** Two records of one play, for only one to stay. With minutes of its own on each side both stay,
 *  the shared ones once, unless the user's word is on either. */
function isSamePlay(a: Play, b: Play): boolean {
  const [one, other] = [a.session, b.session];
  if (!meets(a, b) || !isMostly(one, other)) return false;
  return a.touched || b.touched || isWithin(one, other) || isWithin(other, one);
}

const named = (revisions: readonly Revision[] = []) =>
  new Set(inForce(revisions).flatMap(sessionsOf));

function playsHere({ sessions, open, device, revised }: Held): Play[] {
  const changed = named(revised?.revisions);
  const all = [...sessions, ...open, ...(revised?.observed ?? [])];
  const byId = new Map(all.map((s) => [exportId(s, device), s]));
  return [...byId].map(([id, session]) => ({
    id,
    session,
    observedMs: session.corrected?.observedMs ?? session.activeMs,
    touched: session.corrected !== undefined || session.revised !== undefined || changed.has(id),
  }));
}

function playsIn({ sessions, revisions }: ExportFile, here: readonly Play[]): Play[] {
  const changed = named(revisions);
  for (const { id, touched } of here) if (touched) changed.add(id);
  return sessions.map(({ session, correctedMs }: ImportedSession) => ({
    id: session.id,
    session,
    observedMs: session.activeMs,
    touched: correctedMs !== undefined || changed.has(session.id),
  }));
}

/** Every play either side has, one that both have as far as either tells it. */
function known(here: readonly Play[], coming: readonly Play[]): Play[] {
  const plays = new Map(here.map((play) => [play.id, play]));
  for (const play of coming) {
    const held = plays.get(play.id);
    if (!held || play.session.end > held.session.end) plays.set(play.id, play);
  }
  return [...plays.values()];
}

function grouped<K>(plays: readonly Play[], keyOf: (play: Play) => K): ReadonlyMap<K, Play[]> {
  const groups = new Map<K, Play[]>();
  for (const play of plays) {
    const key = keyOf(play);
    const group = groups.get(key);
    if (group) group.push(play);
    else groups.set(key, [play]);
  }
  return groups;
}

const byGame = (plays: readonly Play[]) => grouped(plays, ({ session }) => session.appId);

/** The plays in groups that share no instant with one another. */
function apart(plays: readonly Play[]): Play[][] {
  const groups: Play[][] = [];
  let end = Number.NEGATIVE_INFINITY;
  for (const play of [...plays].sort((a, b) => a.session.start - b.session.start)) {
    if (play.session.start >= end) groups.push([]);
    groups.at(-1)?.push(play);
    end = Math.max(end, play.session.end);
  }
  return groups;
}

/** Everything that is the same play as the one given, one record leading to the next. */
function around(first: Play, plays: readonly Play[]): ReadonlySet<Play> {
  const met = new Set([first]);
  const reached = (play: Play) => plays.filter((other) => isSamePlay(play, other));
  for (const play of met) for (const other of reached(play)) met.add(other);
  return met;
}

function samePlays(plays: readonly Play[]): ReadonlySet<Play>[] {
  const found = new Set<ReadonlySet<Play>>();
  const seen = new Set<Play>();
  for (const play of plays) {
    if (seen.has(play)) continue;
    const met = around(play, plays);
    for (const each of met) seen.add(each);
    found.add(met);
  }
  return [...found];
}

/** What weighs for one device's record of a play: the user's word first, then the time, then an
 *  order all agree on. */
function weightOf(plays: readonly Play[]): readonly [number, number, string] {
  return [
    Number(isTouched(plays)),
    plays.reduce((total, { observedMs }) => total + seconds(observedMs), 0),
    idsOf(plays).sort()[0] ?? "",
  ];
}

const isTouched = (plays: readonly Play[]) => plays.some(({ touched }) => touched);

/** The heavier first; every edition puts the same ones in the same order. */
function byWeight(a: readonly Play[], b: readonly Play[]): number {
  const [mine, other] = [weightOf(a), weightOf(b)];
  const at = mine.findIndex((value, i) => value !== other[i]);
  return at >= 0 && mine[at] > other[at] ? -1 : 1;
}

const idsOf = (plays: readonly Play[]) => plays.map(({ id }) => id);

/** A file without the sessions that are not to come in. */
export function leavingOut(file: ExportFile, ids: ReadonlySet<string>): ExportFile {
  return { ...file, sessions: file.sessions.filter(({ session }) => !ids.has(session.id)) };
}

/** The sessions of a file that one here may take in as it goes on, by their ids. */
export function takenIn(
  { sessions }: ExportFile,
  goingOn: readonly Session[],
  device: string,
): ReadonlySet<string> {
  const isIn = (session: Session) =>
    deviceIn(session.id) !== device &&
    goingOn.some((s) => s.appId === session.appId && s.start <= session.start);
  return new Set(sessions.flatMap(({ session }) => (isIn(session) ? [session.id] : [])));
}

type Ids = ReadonlySet<string>;

/** What becomes of a play that several devices' sessions tell of: what stays out of the file, and
 *  who gives place to whom. */
function settled(plays: readonly Play[], here: Ids) {
  const byDevice = [...grouped(plays, ({ id }) => deviceIn(id)).values()];
  const [first, ...others] = byDevice.sort(byWeight);
  // What the user did on both sides stays on both.
  if (others.some(isTouched))
    return { out: idsOf(plays).filter((id) => !here.has(id)), from: [], to: [] };
  const out = idsOf(others.flat());
  return { out, from: out.filter((id) => here.has(id)), to: idsOf(first) };
}

/** What is left of a session once another has the minutes they share; null for nothing. */
function rest(s: Session | null, by: Session): Session | null {
  if (!s || shared(s, by) <= 0) return s;
  if (by.start > s.start) return cutSession(s, by.start)[0];
  return by.end < s.end ? cutSession(s, by.end)[1] : null;
}

/** The sessions that come in, each without the minutes the ones here tell of: a game closed and
 *  opened again goes on in one edition's session, and starts anew in the other's. */
function withoutShared(
  file: ExportFile,
  coming: readonly Play[],
  here: readonly Play[],
): ExportFile {
  const plays = new Map(coming.map((play) => [play.id, play]));
  const games = byGame(here);
  const left = (session: Session) => {
    const play = plays.get(session.id);
    if (!play || play.touched) return session;
    return (games.get(session.appId) ?? [])
      .filter((other) => meets(play, other))
      .reduce<Session | null>((s, other) => rest(s, other.session), session);
  };
  const sessions = file.sessions.flatMap((entry) => {
    const session = left(entry.session);
    return session ? [{ ...entry, session }] : [];
  });
  return { ...file, sessions };
}

/** Another edition's file, with the device it names its own sessions by. */
export interface HandedFile extends ExportFile {
  readonly device?: string;
}

/** The sessions another edition recorded that are held here with minutes the ones of this edition
 *  tell of too, each without those, by their ids. */
export function withoutOverlap(held: Held, device?: string): ReadonlyMap<string, Session> {
  const plays = playsHere(held);
  const own = byGame(plays.filter(({ id }) => deviceIn(id) === held.device));
  const left = (play: Play) =>
    (own.get(play.session.appId) ?? [])
      .filter((other) => meets(play, other) && !isSamePlay(play, other))
      .reduce<Session | null>((s, other) => rest(s, other.session), play.session);
  const theirs = plays.filter(({ id, touched }) => !touched && deviceIn(id) === device);
  return new Map(
    theirs.flatMap((play) => {
      const session = left(play);
      return session && session !== play.session ? [[play.id, session] as const] : [];
    }),
  );
}

/** What is left of another edition's file, and the history's own sessions that give their place to
 *  fuller ones. */
export function withoutTwice(
  file: ExportFile,
  held: Held,
): { readonly file: ExportFile; readonly giving: readonly GivenPlace[] } {
  const here = playsHere(held);
  const coming = playsIn(file, here);
  const [mine, theirs] = [here, coming].map((plays) => new Set(idsOf(plays)));
  const all = [...byGame(known(here, coming)).values()]
    .flatMap(apart)
    .flatMap(samePlays)
    .map((met) => [...met])
    .filter((met) => met.length > 1 && met.some(({ id }) => theirs.has(id)))
    .map((met) => settled(met, mine));
  const going = new Set(all.flatMap(({ from }) => from));
  const left = leavingOut(file, new Set(all.flatMap(({ out }) => out)));
  return {
    file: withoutShared(
      left,
      coming,
      here.filter(({ id }) => !going.has(id)),
    ),
    giving: all.filter(({ from }) => from.length > 0).map(({ from, to }) => ({ from, to })),
  };
}

const isNoteOf = (ids: readonly string[]) => (r: NoteRecord) =>
  r.kind === "session-note" && r.text !== "" && ids.includes(r.session);

/** Whether the notes of the sessions that go can go to the ones that stay, one to a session. */
export function notesFit(
  { from, to }: GivenPlace,
  held: readonly NoteRecord[],
  coming: readonly NoteRecord[] = [],
): boolean {
  const going = held.filter(isNoteOf(from)).length;
  return going === 0 || (going === 1 && ![...held, ...coming].some(isNoteOf(to)));
}

/** The records with the notes of the sessions that go written on the ones that stay. */
export function notesMoved(
  records: readonly NoteRecord[],
  giving: readonly GivenPlace[],
): NoteRecord[] {
  const places = new Map(giving.flatMap(({ from, to }) => from.map((id) => [id, to[0]] as const)));
  return records.map((r) => {
    const to = r.kind === "session-note" && r.text !== "" ? places.get(r.session) : undefined;
    return to === undefined ? r : ({ ...r, session: to } as NoteRecord);
  });
}

/** What an entry of a file tells of from an instant on, with its share of the time the user set. */
function entryFrom(entry: ImportedSession, at: number): ImportedSession[] {
  const session = fromOn(entry.session, at);
  if (!session) return [];
  if (session === entry.session || entry.correctedMs === undefined) return [{ ...entry, session }];
  const part = length(session) / length(entry.session);
  return [{ ...entry, session, correctedMs: Math.round(entry.correctedMs * part) }];
}

/** What a file tells of from an instant on, for a history deleted at it. */
export function since(file: HandedFile, at: number): HandedFile {
  return {
    ...file,
    sessions: file.sessions.flatMap((entry) => entryFrom(entry, at)),
    daily: file.daily.filter((d) => d.start >= at),
    revisions: file.revisions?.filter((r) => r.at >= at),
    earlier: file.earlier?.filter((t) => t.at >= at),
    notes: file.notes?.filter((n) => n.at >= at),
  };
}
