// What a history file holds and the history lacks. A folded day keeps no ids, so what is in it is
// told by its hours: an entry outside them was never folded there, and one inside may have been.
import type { Session } from "../sessions/sessions";
import { dayIndex, SECOND } from "../shared/time";
import type { ExportFile, ImportedSession } from "./import";
import { exportId, markedIn } from "./ids";
import { type DailyAggregate, dailyKey } from "./records";

/** The history a file is read against, its open sessions among the others. */
export interface HeldHistory {
  readonly sessions: readonly Session[];
  readonly daily: readonly DailyAggregate[];
  readonly device: string;
  /** Full ids of what is not to be added, though no session here reads as it. */
  readonly settled: ReadonlySet<string>;
}

export interface MissingScope {
  readonly tzOffsetMin: number;
  /** What ended before it is too old to keep. */
  readonly oldest: number;
  /** What ended since it is kept whole. */
  readonly whole: number;
}

/** What to add, each day as it stays, and the keys of the days that give way to the file's. */
export interface Missing {
  readonly sessions: readonly ImportedSession[];
  readonly daily: readonly DailyAggregate[];
  readonly dropped: ReadonlySet<string>;
  /** Entries of either side left out for a fuller part of the same day that does not cover them. */
  readonly unsure: number;
}

/** Days of one game and account on one device, folded on either side, with the hours in common. */
interface Stretch {
  readonly sessions: ImportedSession[];
  readonly days: DailyAggregate[];
  readonly folded: DailyAggregate[];
  /** The sessions the history has whole and the file does not. */
  whole: readonly Session[];
  /** Whether the history has some of it whole. */
  mixed: boolean;
}

function group<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(keyOf(item));
    if (group) group.push(item);
    else groups.set(keyOf(item), [item]);
  }
  return groups;
}

type Span = Pick<Session, "start" | "end">;

const outside = (item: Span, held: Span) =>
  (item.start >= held.end && item.end > held.end) ||
  (item.end <= held.start && item.start < held.start);

/** Tells the sessions the held day cannot hold. A clock that was set may have moved its hours. */
const newTo =
  (day: DailyAggregate) =>
  ({ session }: ImportedSession) =>
    !session.flags.clockAdjusted && outside(session, day);

function bothDays(a: DailyAggregate, b: DailyAggregate): DailyAggregate {
  const corrected = (a.corrected ?? 0) + (b.corrected ?? 0);
  return {
    ...b,
    ...a,
    start: Math.min(a.start, b.start),
    end: Math.max(a.end, b.end),
    sessions: a.sessions + b.sessions,
    activeMs: a.activeMs + b.activeMs,
    longestMs: Math.max(a.longestMs, b.longestMs),
    continued: a.continued + b.continued,
    ...(corrected > 0 && { corrected }),
  };
}

/** Play a folded day may have counted: one session, or as many as another day tells. */
type Counted = Pick<Session, "start" | "end" | "activeMs"> & {
  readonly sessions?: number;
  readonly corrected?: Session["corrected"] | number;
};

/** The time a folded day counted a session for: the corrected one when it counted corrections. */
const countedMs = (day: DailyAggregate, { activeMs, corrected }: Counted) =>
  typeof corrected === "object" && !day.corrected ? corrected.observedMs : activeMs;

/** What a folded day holds besides the play the history has within its hours, which it may have
 *  counted; nothing when it is no more than that. */
export function restOf(day: DailyAggregate, held: readonly Counted[]): DailyAggregate[] {
  const within = held.filter((s) => !outside(day, s));
  if (within.length === 0) return [day];
  const sessions = within.reduce((left, s) => left - (s.sessions ?? 1), day.sessions);
  if (sessions <= 0) return [];
  const activeMs = Math.max(
    0,
    within.reduce((left, s) => left - countedMs(day, s), day.activeMs),
  );
  const corrected = Math.max(0, (day.corrected ?? 0) - within.filter((s) => s.corrected).length);
  return [
    {
      ...day,
      sessions,
      activeMs,
      longestMs: Math.min(day.longestMs, activeMs),
      continued: Math.min(day.continued, sessions),
      corrected: Math.min(corrected, sessions) || undefined,
    },
  ];
}

const count = (daily: readonly DailyAggregate[], sessions: readonly unknown[]) =>
  daily.reduce((total, d) => total + d.sessions, sessions.length);

const NONE: ReadonlySet<string> = new Set();

/** A session's time as its history shows it. */
const keptMs = (s: ImportedSession) => s.correctedMs ?? s.session.activeMs;

/** Whether `sessions` are just what is folded: the times agree but for the seconds a file
 *  rounds to. */
function areIn(folded: readonly DailyAggregate[], sessions: readonly ImportedSession[]): boolean {
  const counted = count(folded, []);
  const ms = folded.reduce((total, d) => total + d.activeMs, 0);
  const left = sessions.reduce((rest, s) => rest - keptMs(s), ms);
  return sessions.length === counted && Math.abs(left) <= counted * SECOND;
}

/** Whether a stretch the history has whole but for its folded part can be whole again. */
function unfolds(
  { sessions, days, folded, mixed }: Stretch,
  fresh: readonly ImportedSession[],
  whole: number,
): boolean {
  const inside = sessions.filter((s) => !fresh.includes(s));
  return (
    days.length === 0 &&
    (mixed || fresh.length > 0) &&
    sessions.every(({ session: s }) => s.end >= whole) &&
    areIn(folded, inside)
  );
}

const covers = (spans: readonly Span[], item: Span) =>
  spans.some((span) => span.start <= item.start && span.end >= item.end);

/** From the first start to the last end of a file's stretch. */
function hoursOf({ sessions, days }: Stretch): Span {
  const spans = [...sessions.map((s) => s.session), ...days];
  return {
    start: spans.reduce((first, s) => Math.min(first, s.start), Number.POSITIVE_INFINITY),
    end: spans.reduce((last, s) => Math.max(last, s.end), 0),
  };
}

/** What surely is not in the held days, each folded day of the file beside the held one. */
function besideOf(stretch: Stretch, rests: readonly DailyAggregate[]) {
  const { folded } = stretch;
  const held = new Map(folded.map((d) => [dailyKey(d), d]));
  const sessions = stretch.sessions.filter((s) => folded.every((d) => newTo(d)(s)));
  const days = rests.filter((d) => folded.every((other) => outside(d, other)));
  const daily = days.map((d) => {
    const same = held.get(dailyKey(d));
    return same ? bothDays(same, d) : d;
  });
  return { sessions, days, daily };
}

/** One stretch's missing part: what surely is not in the held days, or all of the file's in
 *  their place when that still is the one with more sessions, or the same ones whole. */
function missingPart(stretch: Stretch, whole: number): Missing {
  const { sessions, days, folded } = stretch;
  const rests = days.flatMap((d) => restOf(d, stretch.whole));
  if (folded.length === 0) return { sessions, daily: rests, dropped: NONE, unsure: 0 };
  const beside = besideOf(stretch, rests);
  const enough = count(rests, sessions) <= count([...folded, ...beside.days], beside.sessions);
  if (enough && !unfolds(stretch, beside.sessions, whole)) {
    const out = [
      ...sessions.filter((s) => !beside.sessions.includes(s)).map((s) => s.session),
      ...rests.filter((d) => !beside.days.includes(d)),
    ];
    const unsure = out.filter((item) => !covers(folded, item)).length;
    return { sessions: beside.sessions, daily: beside.daily, dropped: NONE, unsure };
  }
  const unsure = folded.filter((d) => !covers([hoursOf(stretch)], d)).length;
  return { sessions, daily: rests, dropped: new Set(folded.map(dailyKey)), unsure };
}

/** Names that stand for one another. */
class Names {
  private readonly next = new Map<string, string>();

  of(name: string): string {
    let at = name;
    for (let to = this.next.get(at); to !== undefined; to = this.next.get(at)) at = to;
    return at;
  }

  join(a: string, b: string): void {
    const [from, to] = [this.of(a), this.of(b)];
    if (from !== to) this.next.set(from, to);
  }
}

type Play = Pick<Session, "appId" | "account" | "device">;

const laneOf = (item: Play, own: string) =>
  `${item.device ?? own}/${item.appId}/${item.account ?? "none"}`;

const observedMs = (s: Session) => s.corrected?.observedMs ?? s.activeMs;

/** Whether the file tells further a session the history has: one cut at its last sign of life, or
 *  whose game was opened again in it after the history heard of it. */
const goesOn = (cut: Session, whole: Session) =>
  cut.endReason !== "open" &&
  whole.start === cut.start &&
  whole.end > cut.end &&
  whole.activeMs >= observedMs(cut) - SECOND;

/** The file's play by stretches: its days, joined with the held ones whose hours they meet,
 *  since another time zone may have put the same play in another day. */
class Stretches {
  private readonly names = new Names();
  private readonly byName = new Map<string, Stretch>();
  private readonly folded: ReadonlyMap<string, readonly DailyAggregate[]>;

  constructor(
    private readonly held: HeldHistory,
    private readonly dayOf: (s: Session) => string,
  ) {
    this.folded = group(held.daily, (d) => laneOf(d, held.device));
  }

  /** Joins an item's day with every held day it meets; all of them before any is asked for. */
  meet(item: Span & Play, day: string): void {
    for (const d of this.folded.get(laneOf(item, this.held.device)) ?? [])
      if (!outside(item, d)) this.names.join(day, dailyKey(d));
  }

  at(day: string): Stretch {
    const name = this.names.of(day);
    const found = this.byName.get(name) ?? emptyStretch();
    this.byName.set(name, found);
    return found;
  }

  /** The stretches the file reaches, with what the history has folded and whole of them. */
  filled(): Stretch[] {
    const reached = (day: string) => this.byName.get(this.names.of(day));
    for (const d of this.held.daily) reached(dailyKey(d))?.folded.push(d);
    for (const s of this.held.sessions) {
      const stretch = reached(this.dayOf(s));
      if (stretch) stretch.mixed = true;
    }
    return [...this.byName.values()];
  }
}

/**
 * The entries of a file the history lacks, by their export ids and their hours. They are read
 * against the history as it stands, never against each other: a file counts nothing twice.
 */
export function missingFrom(
  file: Pick<ExportFile, "sessions" | "daily">,
  held: HeldHistory,
  { tzOffsetMin, oldest, whole }: MissingScope,
): Missing {
  const own = held.device;
  const dayOf = (s: Session) =>
    dailyKey({ ...s, day: dayIndex(s.start, tzOffsetMin), device: s.device ?? own });
  const known = new Map(held.sessions.map((s) => [exportId(s, own), s]));
  const longer = file.sessions.filter(({ session: s }) => {
    const here = known.get(s.id);
    return here !== undefined && goesOn(here, s);
  });
  // A folded day it meets may have counted the rest of it: then the cut one stays, in doubt.
  const foldedIn = group(held.daily, (d) => laneOf(d, own));
  const clear = longer.filter(({ session: s }) =>
    (foldedIn.get(laneOf(s, own)) ?? []).every((d) => outside(s, d)),
  );
  // What the file has whole is not in its folded days, so it takes nothing from them.
  const apart = new Set(file.sessions.map(({ session }) => session.id));
  const others = group(
    held.sessions.filter((s) => !apart.has(exportId(s, own))),
    (s) => laneOf(s, own),
  );
  const isHere = (id: string) => known.has(id) || held.settled.has(id);
  const told = file.sessions.map(({ session }) => session);
  const gone = markedIn(told, held.settled, isHere);
  const isFresh = (s: Session) => s.end >= oldest && !isHere(s.id) && !gone.has(s);
  const fresh = file.sessions.filter(({ session }) => isFresh(session));
  const days = fullestDays(file.daily.filter((d) => d.end >= oldest));
  const stretches = new Stretches(held, dayOf);
  for (const { session: s } of fresh) stretches.meet(s, dayOf(s));
  for (const d of days) stretches.meet(d, dailyKey(d));
  for (const s of fresh) stretches.at(dayOf(s.session)).sessions.push(s);
  for (const d of days) {
    const stretch = stretches.at(dailyKey(d));
    stretch.days.push(d);
    stretch.whole = others.get(laneOf(d, own)) ?? [];
  }
  const parts = stretches.filled().map((stretch) => missingPart(stretch, whole));
  return {
    sessions: [...clear, ...parts.flatMap((part) => part.sessions)],
    daily: parts.flatMap((part) => part.daily),
    dropped: new Set(parts.flatMap((part) => [...part.dropped])),
    unsure: parts.reduce((total, part) => total + part.unsure, longer.length - clear.length),
  };
}

const emptyStretch = (): Stretch => ({
  sessions: [],
  days: [],
  folded: [],
  whole: [],
  mixed: false,
});

/** One entry a day: the one with more sessions, should a file have two. */
function fullestDays(days: readonly DailyAggregate[]): DailyAggregate[] {
  const byKey = new Map<string, DailyAggregate>();
  for (const d of [...days].sort((a, b) => a.sessions - b.sessions)) byKey.set(dailyKey(d), d);
  return [...byKey.values()];
}
