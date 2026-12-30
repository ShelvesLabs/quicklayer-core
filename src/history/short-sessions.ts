// The accidental launches a history kept, found together so they can go out together.
import { DEFAULT_BUILDER_OPTIONS, type Session } from "../sessions/sessions";
import type { HistoryView } from "./store";

/**
 * Which sessions to find.
 * @since 0.3.0
 */
export interface ShortQuery {
  /** The longest time played, in ms. */
  readonly maxMs: number;
  /** Now, in ms since the epoch: a session that may still go on is left out. */
  readonly now: number;
  /** The first start, in ms since the epoch; any when left out. */
  readonly from?: number;
  /** Before this start, in ms since the epoch; any when left out. */
  readonly to?: number;
  /** The games' app ids; every one when left out. */
  readonly games?: ReadonlySet<number>;
}

/**
 * The sessions found, to show before anything is done with them.
 * @since 0.3.0
 */
export interface ShortSessions {
  /** The sessions, oldest first. */
  readonly sessions: readonly Session[];
  /** Their time, in ms. */
  readonly activeMs: number;
  /** Their games, by app id. */
  readonly games: readonly number[];
}

/**
 * The finished sessions no longer than `maxMs`, of the days kept whole. Their ids go to an
 * `exclude` change, which takes them all out at once and is taken back as one.
 * @since 0.3.0
 */
export function shortSessions(
  view: Pick<HistoryView, "sessions">,
  { maxMs, now, from = 0, to = now, games }: ShortQuery,
): ShortSessions {
  const settled = now - DEFAULT_BUILDER_OPTIONS.recoveryGapMs;
  const isFound = (s: Session) =>
    s.activeMs <= maxMs && s.end <= settled && s.start >= from && s.start < to;
  const sessions = view.sessions.filter((s) => isFound(s) && (games?.has(s.appId) ?? true));
  return {
    sessions,
    activeMs: sessions.reduce((sum, s) => sum + s.activeMs, 0),
    games: [...new Set(sessions.map((s) => s.appId))],
  };
}
