// A game's play habits as other products read them: counts and times over the last week and
// 30 days, and the last session. Only what was captured counts, never the client's own total.
import type { GameSummary, PeriodSummary } from "./summary";

/** What the captured history says of one game's play. */
export interface GameHabits {
  readonly sessions30: number;
  readonly capturedWeekMs: number;
  readonly captured30Ms: number;
  readonly activeDays30: number;
  /** Null without a session in the last 30 days. */
  readonly averageSessionMs: number | null;
  /** When the game was last played, in milliseconds since the epoch. */
  readonly lastPlayed: number;
}

/** The summaries habits are read from: the week, the 30 days and the whole history. */
export interface HabitSummaries {
  readonly week: PeriodSummary;
  readonly month: PeriodSummary;
  readonly all: PeriodSummary;
}

const gameIn = (summary: PeriodSummary, appId: number): GameSummary | undefined =>
  summary.games.find((g) => g.appId === appId);

const UNPLAYED = { sessions: 0, activeMs: 0, days: 0 };

/**
 * The game's habits, or null when the history holds nothing of it: a game never captured is
 * unknown, not unplayed. Within a known game, a window it was not played in counts zero.
 */
export function gameHabits(summaries: HabitSummaries, appId: number): GameHabits | null {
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
  };
}
