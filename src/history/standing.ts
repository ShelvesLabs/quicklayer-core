// What a deletion leaves of the log: the games still open, as started at it, what
// was so then, and the rest of the sessions it falls in.
import type { RawEvent } from "../sessions/events";
import type { Session } from "../sessions/sessions";
import { cutSession } from "./revisions";

const STATES: ReadonlySet<string> = new Set(["account", "focus", "idle", "input"]);

function topicOf(e: RawEvent, open: ReadonlySet<number>): string | null {
  if (e.kind === "app.start") return open.has(e.appId) ? `game ${e.appId}` : null;
  return STATES.has(e.kind) ? e.kind : null;
}

/** An event at another moment: both clocks move alike. */
const movedBy = (e: RawEvent, ms: number): RawEvent =>
  ms === 0 ? e : { ...e, at: e.at + ms, mono: e.mono + ms };

/** An event of before the instant, as of it. */
function asOf(e: RawEvent, at: number): RawEvent {
  if (e.at >= at) return e;
  const moved = movedBy(e, at - e.at);
  return moved.kind === "app.start" ? { ...moved, snapshot: true } : moved;
}

/** The last word of a run on each game open and each state, from the instant on. */
export function standingAt(
  raw: readonly RawEvent[],
  run: number | null,
  open: readonly Session[],
  at: number,
): RawEvent[] {
  const games = new Set(open.map((s) => s.appId));
  const last = new Map<string, RawEvent>();
  for (const e of raw) {
    const topic = e.run === run ? topicOf(e, games) : null;
    if (topic) last.set(topic, e);
  }
  return [...last.values()].sort((a, b) => a.seq - b.seq).map((e) => asOf(e, at));
}

/** What a session tells of from an instant on, with its share of the time; null for nothing. */
export function fromOn(s: Session, at: number): Session | null {
  if (s.start >= at) return s;
  if (s.end <= at) return null;
  const [, left] = cutSession(s, at);
  return { ...left, flags: { ...left.flags, startUncertain: true } };
}

/** The closed sessions of plays that began before the instant. */
export function closedOver(
  raw: readonly RawEvent[],
  sessions: readonly Session[],
  at: number,
): Session[] {
  const told = new Map(raw.map((e) => [e.seq, e.at]));
  return sessions.filter((s) => Math.min(s.start, told.get(s.originSeq) ?? s.start) < at);
}

/** Whether an event tells of one of the sessions: a start or a stop of its game, up to its last. */
export const tellsOf = (e: RawEvent, sessions: readonly Session[]) =>
  "appId" in e && sessions.some((s) => s.appId === e.appId && e.seq <= s.lastSeq);

/** A moment by both clocks. */
export type Moment = Pick<RawEvent, "at" | "mono">;

/** How long one moment is after another, none unless both clocks say so. */
const after = (a: Moment, b: Moment) => Math.max(0, Math.min(a.at - b.at, a.mono - b.mono));

/** Room in a run for a signal told late: it goes before no play already told of, and the states
 *  told since hold as of it. */
export function roomFor(
  raw: readonly RawEvent[],
  run: number | null,
  told: Moment,
): { readonly raw: RawEvent[]; readonly moment: Moment } {
  const last = [...raw].reverse().find((e) => e.run !== run || !STATES.has(e.kind));
  const late = last?.run === run ? after(last, told) : 0;
  const moment = { at: told.at + late, mono: told.mono + late };
  return { raw: raw.map((e) => (e.run === run ? movedBy(e, -after(e, moment)) : e)), moment };
}
