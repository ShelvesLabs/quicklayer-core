// Sessions and daily totals written by hand for the reports, and random ones around a date.
import { zoneClock } from "@shelveslabs/data";
import { type DailyAggregate, foldIntoDaily } from "../../src/history/records";
import type { Session } from "../../src/sessions/sessions";
import { DAY, MINUTE } from "../../src/shared/time";
import type { Calendar } from "../../src/stats/periods";
import type { PlayHistory } from "../../src/stats/plays";
import { rng } from "../helpers";

export const DEVICE = "a".repeat(32);
export const OTHER = "b".repeat(32);

export const at = (text: string) => Date.parse(text);

export const calendarIn = (timeZone: string, now: number): Calendar => {
  const zone = zoneClock(timeZone);
  return { now, tzOffsetMin: (t) => -zone.offsetMinutes(t) };
};

/** A session of `minutes`, played whole unless told otherwise. */
export const session = (
  appId: number,
  start: number,
  minutes: number,
  over: Partial<Session> = {},
): Session => ({
  id: `${appId}@${start}`,
  appId,
  start,
  end: start + minutes * MINUTE,
  activeMs: minutes * MINUTE,
  idleMs: 0,
  uncertainMs: 0,
  interruptions: 0,
  restarts: 0,
  resumed: false,
  endReason: "stop",
  flags: {},
  firstSeq: 1,
  lastSeq: 2,
  originSeq: 1,
  ...over,
});

export const history = (
  sessions: readonly Session[],
  daily: readonly DailyAggregate[] = [],
): PlayHistory => ({ sessions, daily, open: [], device: DEVICE });

/** `count` sessions of five games over the days before `now`, some of them at the same time. */
export function randomSessions(seed: number, count: number, days: number, now: number): Session[] {
  const next = rng(seed);
  return Array.from({ length: count }, () => {
    const minutes = 5 + Math.floor(next() * 300);
    const start = Math.floor(now - next() * days * DAY - minutes * MINUTE);
    return session(1 + Math.floor(next() * 5), start, minutes, {
      activeMs: Math.floor(minutes * MINUTE * (0.5 + next() / 2)),
      uncertainMs: next() < 0.1 ? MINUTE : 0,
      device: next() < 0.2 ? OTHER : undefined,
    });
  }).sort((a, b) => a.start - b.start);
}

/** The same history with what ended before `before` folded into daily totals. */
export function foldedBefore(sessions: readonly Session[], before: number, tzOffsetMin: number) {
  const old = sessions.filter((s) => s.end < before);
  return history(
    sessions.filter((s) => s.end >= before),
    foldIntoDaily([], old, DEVICE, tzOffsetMin),
  );
}
