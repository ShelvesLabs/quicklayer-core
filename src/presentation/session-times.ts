// When a session starts and ends while its fields are being set: two instants, read and set as the
// clock on the wall shows them. An end the user does not touch stays to the millisecond.
import { type Calendar, DAY, localDay, MINUTE, SECOND, type Session } from "../index";

/** A session's hours and time as the fields hold them, and as they opened. */
export interface SessionTimes {
  /** In ms since the epoch, as the end is. */
  readonly start: number;
  readonly end: number;
  readonly activeMs: number;
  readonly from: Pick<Session, "start" | "end" | "activeMs">;
}

export const openedAt = ({ start, end, activeMs }: SessionTimes["from"]): SessionTimes => ({
  start,
  end,
  activeMs,
  from: { start, end, activeMs },
});

/** What the clock on the wall shows at an instant, counted as if it were UTC. */
const wallOf = (at: number, calendar: Calendar) => at - calendar.tzOffsetMin(at) * MINUTE;

const sinceMidnight = (at: number, calendar: Calendar) =>
  ((wallOf(at, calendar) % DAY) + DAY) % DAY;

/** The minutes since midnight that the clock shows. */
export const clockMinute = (at: number, calendar: Calendar) =>
  Math.floor(sinceMidnight(at, calendar) / MINUTE);

/** The instants a clock shows a time at: two in the hour it goes over again. In the hour it skips
 *  there is none, and these are the times just as far before the skip and after it. */
function instantsOf(wall: number, calendar: Calendar): number[] {
  const offsets = [wall - DAY, wall + DAY].map((near) => calendar.tzOffsetMin(near));
  const found = [...new Set(offsets)].map((offset) => wall + offset * MINUTE);
  const shown = found.filter((at) => wallOf(at, calendar) === wall);
  return shown.length > 0 ? shown : found;
}

const nearest = (instants: readonly number[], to: number) =>
  instants.reduce((a, b) => (Math.abs(b - to) < Math.abs(a - to) ? b : a));

/** The instant the clock shows a time at, the one closest to `near` when there are two. */
export const instantAt = (day: number, minute: number, near: number, calendar: Calendar) =>
  nearest(instantsOf(day * DAY + minute * MINUTE, calendar), near);

/** Back on the minute it opened at, an end is what it was, its seconds too. */
const orAsOpened = (at: number, opened: number) =>
  at <= opened && opened < at + MINUTE ? opened : at;

/** On another day the session goes whole: the clock shows the same start and it lasts as long. */
export function onDay(times: SessionTimes, day: number, calendar: Calendar): SessionTimes {
  const { start, end } = times;
  const wall = day * DAY + sinceMidnight(start, calendar);
  const moved = nearest(
    instantsOf(wall, calendar),
    start + (day - localDay(start, calendar)) * DAY,
  );
  return { ...times, start: moved, end: moved + end - start };
}

export function startingAt(times: SessionTimes, minute: number, calendar: Calendar): SessionTimes {
  const { start, from } = times;
  const moved = instantAt(localDay(start, calendar), minute, start, calendar);
  return { ...times, start: orAsOpened(moved, from.start) };
}

/** The first time after the start that the clock shows the minute. Of a session that opened
 *  longer than a day, the time closest to where it ends. */
function endFor({ start, end, from }: SessionTimes, minute: number, calendar: Calendar): number {
  const isLong = from.end - from.start >= DAY;
  const first = isLong ? localDay(end, calendar) - 1 : localDay(start, calendar);
  const days = [0, 1, 2].map((n) =>
    instantsOf((first + n) * DAY + minute * MINUTE, calendar).filter((at) => at > start),
  );
  const near = isLong ? days.flat() : days.find((instants) => instants.length > 0);
  return nearest(near ?? [], end);
}

export const endingAt = (
  times: SessionTimes,
  minute: number,
  calendar: Calendar,
): SessionTimes => ({
  ...times,
  end: orAsOpened(endFor(times, minute, calendar), times.from.end),
});

/** Whether the hours are not the ones the fields opened on. */
export const isMoved = ({ start, end, from }: SessionTimes) =>
  start !== from.start || end !== from.end;

/** The time played in whole seconds, as the history takes it: no more of them than the hours
 *  hold, when the time itself fits there. */
export function wholeSeconds({ start, end, activeMs }: SessionTimes): number {
  const rounded = Math.round(activeMs / SECOND) * SECOND;
  const room = end - start;
  return rounded > room && activeMs <= room ? rounded - SECOND : rounded;
}
