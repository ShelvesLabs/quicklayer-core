// The time a span's play adds up to, counted the same way by the statistics page and the Deck
// Shelves history provider.
import type { DailyAggregate } from "../history/records";
import { type Session, totalActiveMs } from "../sessions/sessions";

export interface TimePlayed {
  /** Active time, with time two games shared counted once, in ms. */
  readonly activeMs: number;
  /** Time two games shared, in ms. */
  readonly overlapMs: number;
  /** Some of it was measured without being sure, or two games shared it. */
  readonly estimated: boolean;
  /** Some of it is a time the user set by hand. */
  readonly corrected: boolean;
}

// A corrected session holds the time the user set, so its flags no longer make it uncertain.
export function uncertain(s: Session): boolean {
  if (s.corrected) return false;
  const f = s.flags;
  return (
    s.uncertainMs > 0 ||
    f.startUncertain === true ||
    f.endUncertain === true ||
    f.capped === true ||
    f.clockAdjusted === true ||
    f.suspendUncertain === true
  );
}

/** Daily totals have no start and end per session, so only sessions can overlap. */
export function timePlayed(
  sessions: readonly Session[],
  daily: readonly DailyAggregate[],
): TimePlayed {
  const total = totalActiveMs(sessions);
  return {
    activeMs: total.activeMs + daily.reduce((sum, d) => sum + d.activeMs, 0),
    overlapMs: total.overlapMs,
    estimated: total.overlapMs > 0 || sessions.some(uncertain),
    corrected: sessions.some((s) => s.corrected) || daily.some((d) => (d.corrected ?? 0) > 0),
  };
}
