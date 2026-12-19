// A game's play habits as other products read them: counts and times over the last week and
// 30 days, the last session and the battery it drains. Only what was captured counts, never the
// client's own total.
import type { Session } from "../sessions/sessions";
import { MINUTE } from "../shared/time";
import type { GameSummary, PeriodSummary } from "./summary";

/** What the captured history says of one game's play. */
export interface GameHabits {
  /** Sessions in the last 30 days. */
  readonly sessions30: number;
  /** Captured time in the last 7 days, in ms. */
  readonly capturedWeekMs: number;
  /** Captured time in the last 30 days, in ms. */
  readonly captured30Ms: number;
  /** Days played in the last 30. */
  readonly activeDays30: number;
  /** Null without a session in the last 30 days. */
  readonly averageSessionMs: number | null;
  /** When the game was last played, in milliseconds since the epoch. */
  readonly lastPlayed: number;
  /** Battery percent used per hour played; null below `BATTERY_MIN_MS` of readings. */
  readonly batteryPerHour: number | null;
}

/** The summaries habits are read from: the week, the 30 days and the whole history. */
export interface HabitSummaries {
  /** The last 7 days. */
  readonly week: PeriodSummary;
  /** The last 30 days. */
  readonly month: PeriodSummary;
  /** Everything the history holds. */
  readonly all: PeriodSummary;
}

const gameIn = (summary: PeriodSummary, appId: number): GameSummary | undefined =>
  summary.games.find((g) => g.appId === appId);

const UNPLAYED = { sessions: 0, activeMs: 0, days: 0 };

/**
 * The game's habits, or null when the history holds nothing of it: a game never captured is
 * unknown, not unplayed. Within a known game, a window it was not played in counts zero.
 */
export function gameHabits(
  summaries: HabitSummaries,
  appId: number,
  battery: ReadonlyMap<number, number> = new Map(),
): GameHabits | null {
  const ever = gameIn(summaries.all, appId);
  if (!ever) return null;
  const month = gameIn(summaries.month, appId) ?? UNPLAYED;
  return {
    sessions30: month.sessions,
    capturedWeekMs: (gameIn(summaries.week, appId) ?? UNPLAYED).activeMs,
    captured30Ms: month.activeMs,
    activeDays30: month.days,
    averageSessionMs: month.sessions > 0 ? Math.round(month.activeMs / month.sessions) : null,
    lastPlayed: ever.lastPlayed,
    batteryPerHour: battery.get(appId) ?? null,
  };
}

/** The least play, on this device's battery, a game's drain rate is told from. */
export const BATTERY_MIN_MS = 30 * MINUTE;

const HOUR = 60 * MINUTE;

/** A session played on this device's battery that used some of it, with no absence long enough
 *  to count as idle: the battery it used would then be spread over time nobody played. A session
 *  that charged counts only for what it used off power, over the time it played off power. */
const drained = (s: Session, since: number) =>
  s.start >= since &&
  s.device === undefined &&
  s.idleMs === 0 &&
  (s.battery?.state === "discharge" || (s.battery?.used ?? 0) > 0);

/** Battery spent over some play. */
export interface BatteryUse {
  /** Percent of the battery, summed over the sessions. */
  readonly percent: number;
  /** The time played in those sessions, in ms. */
  readonly playedMs: number;
}

const used = (s: Session) => s.battery?.used ?? (s.battery?.from ?? 0) - (s.battery?.to ?? 0);

/** The play time the battery use was spread over: off power only, when the session charged. */
const playedOnBattery = (s: Session) => s.battery?.usedMs ?? s.activeMs;

/** What this device's sessions read as draining used, or null when none did. */
export function batteryUse(sessions: readonly Session[]): BatteryUse | null {
  const draining = sessions.filter((s) => drained(s, Number.NEGATIVE_INFINITY));
  if (draining.length === 0) return null;
  return {
    percent: draining.reduce((n, s) => n + used(s), 0),
    playedMs: draining.reduce((n, s) => n + playedOnBattery(s), 0),
  };
}

/**
 * Each game's battery percent used per hour played, over the sessions since `since` captured on
 * this device while it discharged. Games with less than `BATTERY_MIN_MS` of those are left out.
 */
export function batteryPerHour(
  sessions: readonly Session[],
  since: number,
): ReadonlyMap<number, number> {
  const totals = new Map<number, { used: number; ms: number }>();
  for (const s of sessions) {
    if (!drained(s, since)) continue;
    const total = totals.get(s.appId) ?? { used: 0, ms: 0 };
    total.used += used(s);
    total.ms += playedOnBattery(s);
    totals.set(s.appId, total);
  }
  const rates = [...totals].filter(([, t]) => t.ms >= BATTERY_MIN_MS);
  return new Map(rates.map(([appId, t]) => [appId, Math.round((t.used / t.ms) * HOUR * 10) / 10]));
}
