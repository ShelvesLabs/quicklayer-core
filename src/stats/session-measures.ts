// What only sessions kept whole can say of a period; a daily total has none of it.
import type { Session } from "../sessions/sessions";
import { DAY, HOUR, MINUTE } from "../shared/time";
import type { Calendar } from "./periods";
import { activeBy, median } from "./plays";
import { uncertain } from "./time-played";

/**
 * One hour of the local day, over all the days of a period.
 * @since 0.3.0
 */
export interface ReportHour {
  /** Sessions that started in it. */
  readonly sessions: number;
  /** Time played in it, in ms: each session's active time spread evenly from its start to its end. */
  readonly activeMs: number;
}

/**
 * The measures of the sessions kept whole.
 * @since 0.3.0
 */
export interface SessionMeasures {
  /** How many sessions they are read from. */
  readonly sessions: number;
  /** The middle session's active time, in ms; null without a session. */
  readonly medianMs: number | null;
  /** The longest session; null without one. */
  readonly longest: Session | null;
  /** Time the player was away, in ms; never part of the active time. */
  readonly idleMs: number;
  /**
   * The part of the active time with input from the player, in ms.
   * @since 0.3.0
   */
  readonly inputMs: number;
  /**
   * The part of the active time with no input from the player, in ms; already inside it.
   * @since 0.3.0
   */
  readonly noInputMs: number;
  /** The part of the active time measured without being sure, in ms; already inside it. */
  readonly uncertainMs: number;
  /** Sessions with a mark of doubt: uncertain time, or a flag. */
  readonly doubtful: number;
  /** Sessions whose time the user set. */
  readonly corrected: number;
  /** Losses of focus long enough to count, added over the sessions. */
  readonly interruptions: number;
  /** Sessions that continue one a sleep or a restart cut. */
  readonly resumed: number;
  /** Sessions that ran while another did. */
  readonly parallel: number;
  /** The 24 hours of the local day, from midnight. */
  readonly hours: readonly ReportHour[];
}

const byStart = (a: Session, b: Session) => a.start - b.start || a.end - b.end;

function parallelIn(sessions: readonly Session[]): number {
  const crossing = new Set<Session>();
  const [first, ...rest] = [...sessions].sort(byStart);
  let last = first;
  for (const s of rest) {
    if (s.start < last.end) crossing.add(last).add(s);
    if (s.end > last.end) last = s;
  }
  return crossing.size;
}

/** The time since local midnight at an instant, in ms. */
const timeOfDay = (at: number, calendar: Calendar) => {
  const local = at - calendar.tzOffsetMin(at) * MINUTE;
  return ((local % DAY) + DAY) % DAY;
};

function hoursOf(sessions: readonly Session[], calendar: Calendar): ReportHour[] {
  const hours = Array.from({ length: 24 }, () => ({ sessions: 0, activeMs: 0 }));
  const hourAt = (time: number) => hours[Math.floor(time / HOUR)];
  for (const s of sessions) {
    hourAt(timeOfDay(s.start, calendar)).sessions++;
    let at = s.start;
    do {
      const time = timeOfDay(at, calendar);
      const next = at + HOUR - (time % HOUR);
      hourAt(time).activeMs += activeBy(s, next) - activeBy(s, at);
      at = next;
    } while (at < s.end);
  }
  return hours;
}

export function measuresOf(sessions: readonly Session[], calendar: Calendar): SessionMeasures {
  const total = (read: (s: Session) => number) => sessions.reduce((n, s) => n + read(s), 0);
  const count = (is: (s: Session) => boolean) => sessions.filter(is).length;
  return {
    sessions: sessions.length,
    medianMs: median(sessions.map((s) => s.activeMs)),
    longest: longestOf(sessions),
    idleMs: total((s) => s.idleMs),
    inputMs: total((s) => s.activeMs - (s.noInputMs ?? 0)),
    noInputMs: total((s) => s.noInputMs ?? 0),
    uncertainMs: total((s) => s.uncertainMs),
    doubtful: count(uncertain),
    corrected: count((s) => s.corrected !== undefined),
    interruptions: total((s) => s.interruptions),
    resumed: count((s) => s.resumed),
    parallel: parallelIn(sessions),
    hours: hoursOf(sessions, calendar),
  };
}

export const longestOf = (sessions: readonly Session[]) =>
  sessions.reduce<Session | null>(
    (longest, s) => (longest && longest.activeMs >= s.activeMs ? longest : s),
    null,
  );
