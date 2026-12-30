// When a file's sessions were played: the instants it has, the local times placed in the import's
// time zone, and the rounding between two sessions in a row taken off.
import { isoInstants, lacksZone, offsetsOf } from "../history/instants";
import { SECOND } from "../shared/time";
import { grouped } from "./grouped";
import type { SourceSession } from "./reading";
import type { RowSession } from "./rows";

/** A file's sessions with their instants, and how many have none. */
export interface Timed {
  readonly sessions: SourceSession[];
  /** Sessions placed by a local time. */
  readonly local: number;
  /** Sessions whose local time is no date at all. */
  readonly malformed: number;
  /** Sessions with a local time and no time zone to read it in. */
  readonly unplaced: number;
}

type Outcome = SourceSession | "malformed" | "unplaced";

// A time by a clock that names no zone: the start is the zone's best reading, and the end
// follows it.
const BY_THE_CLOCK = { startUncertain: true, endUncertain: true } as const;

const lasting = (row: RowSession, start: number, more: Partial<SourceSession> = {}) => {
  const { start: _, localStart: __, ...rest } = row;
  return { ...rest, start, end: start + row.activeMs, ...more };
};

/** A session placed by a zone's clock, where there is a zone to read it in. */
const byTheClock = (row: RowSession, at: number, hasZone: boolean): Outcome =>
  hasZone ? lasting(row, at, { flags: BY_THE_CLOCK }) : "unplaced";

function placer(timeZone: string | undefined): (row: RowSession) => Outcome {
  const offset = timeZone ? offsetsOf(timeZone) : null;
  const read = isoInstants(offset ?? (() => 0));
  return (row) => {
    const text = row.localStart ?? "";
    const at = read(text);
    if (Number.isNaN(at)) return "malformed";
    return lacksZone(text) ? byTheClock(row, at, offset !== null) : lasting(row, at);
  };
}

/**
 * Gives every session its instants. A start with only a local time is read in `timeZone`, an
 * IANA name: an hour the clock went through twice is the first of the two, and one it jumped over
 * is read by the clock before the jump.
 */
export function timed(rows: readonly RowSession[], timeZone: string | undefined): Timed {
  const place = placer(timeZone);
  const outcomes = rows.map((row) =>
    row.start === undefined ? place(row) : lasting(row, row.start),
  );
  const count = (outcome: Outcome) => outcomes.filter((o) => o === outcome).length;
  const sessions = outcomes.filter((o) => typeof o !== "string");
  return {
    sessions,
    local: sessions.filter((s) => s.flags).length,
    malformed: count("malformed"),
    unplaced: count("unplaced"),
  };
}

/** How far a session may end past the start of the next one and still be rounding. */
export const ROUNDING = 2 * SECOND;

const lineOf = (s: SourceSession) => `${s.game}\n${s.device ?? ""}`;

function cutAt(s: SourceSession, next: SourceSession | undefined): SourceSession {
  const over = next ? s.end - next.start : 0;
  const isRounding = over > 0 && over <= ROUNDING && next !== undefined && s.start < next.start;
  return isRounding ? { ...s, end: s.end - over, activeMs: s.activeMs - over } : s;
}

/**
 * Ends a session at the start of the next one of the same game and device when it ends up to two
 * seconds past it, its time cut by as much: the source rounded, and neither is in doubt for it.
 */
export function unrounded(sessions: readonly SourceSession[]): SourceSession[] {
  const lines = grouped(
    [...sessions].sort((a, b) => a.start - b.start),
    lineOf,
  );
  const cut = new Map<SourceSession, SourceSession>();
  for (const line of lines.values())
    for (const [i, s] of line.entries()) cut.set(s, cutAt(s, line[i + 1]));
  return sessions.map((s) => cut.get(s) ?? s);
}
