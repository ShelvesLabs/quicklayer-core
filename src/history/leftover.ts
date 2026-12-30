// What a purge leaves beside the six keys when the version purging knows only those. The value
// kept there says the last end among the sessions and daily totals it was written with: once
// nothing kept began by then, a purge took what there was, and what is kept came after it.
import type { RawEvent } from "../sessions/events";
import type { Session } from "../sessions/sessions";
import type { DailyAggregate } from "./records";

export interface Kept {
  readonly raw: readonly RawEvent[];
  readonly stored: readonly Session[];
  readonly daily: readonly DailyAggregate[];
}

/** The last end among the sessions and the daily totals; undefined with none. */
export function lastEnd({ stored, daily }: Pick<Kept, "stored" | "daily">): number | undefined {
  const ends = [...stored, ...daily].map((each) => each.end);
  return ends.length > 0 ? ends.reduce((last, end) => Math.max(last, end)) : undefined;
}

/** Whether what was kept at `seen` is gone. Never true without that instant: a history that had
 *  no session and no daily total then cannot tell a purge from its first play. */
export function isPurgedSince(seen: number | undefined, { raw, stored, daily }: Kept): boolean {
  if (seen === undefined) return false;
  const began = [...raw.map((e) => e.at), ...[...stored, ...daily].map((each) => each.start)];
  return began.every((at) => at > seen);
}
