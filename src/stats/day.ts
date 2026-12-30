// One local day's sessions in order, where a report has only its totals.
import type { DailyAggregate } from "../history/records";
import type { Session } from "../sessions/sessions";
import { type Calendar, localDay, periodOf } from "./periods";
import { activeBy, type PlayHistory } from "./plays";

/**
 * A session's part of one local day.
 * @since 0.3.0
 */
export interface DaySession {
  /** The whole session. */
  readonly session: Session;
  /** Where its part begins, in ms since the epoch. */
  readonly from: number;
  /** Where its part ends, in ms since the epoch. */
  readonly to: number;
  /** The active time of the part, in ms, its time spread evenly; its days add up to the session's. */
  readonly activeMs: number;
  /** Whether it comes from the day before. A report counts it there, whole. */
  readonly fromEve: boolean;
  /** Whether it goes on into the next day. */
  readonly goesOn: boolean;
  /** Its lane from 0: sessions in one lane never cross. */
  readonly lane: number;
}

/**
 * A local day, from midnight to midnight.
 * @since 0.3.0
 */
export interface DayPlay {
  /** The local day (`dayIndex`). */
  readonly day: number;
  /** Its first instant, in ms since the epoch. */
  readonly from: number;
  /** The first instant of the next day: 23 or 25 hours later where the clock changes. */
  readonly to: number;
  /** The parts of the sessions played in it, in the order they started. */
  readonly sessions: readonly DaySession[];
  /** How many lanes they take; more than one when some ran at once. */
  readonly lanes: number;
  /** The daily totals of sessions that started in it, whose hours are unknown. */
  readonly totals: readonly DailyAggregate[];
}

type Span = Pick<DayPlay, "from" | "to">;

const inOrder = (a: Session, b: Session) =>
  a.start - b.start || a.end - b.end || a.id.localeCompare(b.id);

const touches = (s: Session, { from, to }: Span) =>
  s.start < to && (s.end > from || s.start >= from);

/** The first lane that is free at `from`, taken until `to`. */
function takeLane(ends: number[], from: number, to: number): number {
  const free = ends.findIndex((end) => end <= from);
  const lane = free < 0 ? ends.length : free;
  ends[lane] = to;
  return lane;
}

function partOf(session: Session, day: Span, ends: number[]): DaySession {
  const from = Math.max(session.start, day.from);
  const to = Math.min(session.end, day.to);
  return {
    session,
    from,
    to,
    activeMs: activeBy(session, day.to) - activeBy(session, day.from),
    fromEve: session.start < day.from,
    goesOn: session.end > day.to,
    lane: takeLane(ends, from, to),
  };
}

/**
 * The sessions of a local day in order, the running ones included.
 * @since 0.3.0
 * @example
 * const read = engine.historyView();
 * if (read) {
 *   const calendar = { now: read.now, tzOffsetMin: systemClock.tzOffsetMin };
 *   dayPlay(read.view, engine.today(), calendar).sessions;
 * }
 */
export function dayPlay(history: PlayHistory, day: number, calendar: Calendar): DayPlay {
  const { from, to } = periodOf({ unit: "day", day }, calendar);
  const ends: number[] = [];
  const sessions = [...history.sessions, ...history.open]
    .filter((s) => touches(s, { from, to }))
    .sort(inOrder)
    .map((s) => partOf(s, { from, to }, ends));
  const totals = history.daily.filter((d) => localDay(d.start, calendar) === day);
  return { day, from, to, sessions, lanes: ends.length, totals };
}
