// Effective time: a monotone timeline rebuilt from wall and monotonic clocks, so a clock change
// never creates negative or inflated sessions.
import { MINUTE } from "../shared/time";
import type { RawEvent } from "./events";

/** An event placed on the monotone timeline. */
export interface TimedEvent {
  /** The event. */
  readonly e: RawEvent;
  /** Its time on the timeline, in ms. */
  readonly t: number;
  /** Sleep at the end of the step to this event, read from the clocks: a resume came soon after. */
  readonly slept?: number;
}

/** What correcting the timeline did. */
export interface ClockReport {
  /** Steps where the wall clock disagreed with the monotonic clock (or went backwards). */
  readonly adjustments: number;
  /** Time the timeline took out or added to agree with the monotonic clock, in ms. */
  readonly adjustedMs: number;
}

/** How far the wall and monotonic clocks may disagree before the step is adjusted: 2 minutes. */
export const DEFAULT_CLOCK_TOLERANCE_MS = 2 * MINUTE;

// Below this, a wall clock ahead of the monotonic one is drift between the two, not a sleep.
const MIN_SLEEP_MS = 1000;

interface Step {
  readonly delta: number;
  readonly drift: number;
  readonly slept?: number;
}

const beyond = (e: RawEvent, from: RawEvent, toleranceMs: number) =>
  e.run !== from.run || e.mono - from.mono > toleranceMs;

/** Whether a resume of the same run comes at or after `sorted[i]` within the tolerance. */
function resumeWithin(sorted: readonly RawEvent[], i: number, toleranceMs: number): boolean {
  const from = sorted[i];
  for (let j = i; j < sorted.length; j++) {
    const e = sorted[j];
    if (beyond(e, from, toleranceMs)) return false;
    if (e.kind === "resume") return true;
  }
  return false;
}

/** A wall step taken as it is, never backwards: the part below zero is drift. */
function wallStep(wall: number): Step {
  return { delta: Math.max(0, wall), drift: Math.max(0, -wall) };
}

/** A step with the device awake on both ends, or a sleep the clocks show. */
function awakeStep(
  cur: RawEvent,
  wall: number,
  mono: number,
  toleranceMs: number,
  resumeFollows: boolean,
): Step {
  const jump = cur.kind === "clock.jump";
  // A source may deliver the resume without the suspend: the resume tells a sleep from a clock change.
  if (resumeFollows && !jump && wall - mono >= MIN_SLEEP_MS)
    return { delta: wall, drift: 0, slept: wall - mono };
  if (!jump && Math.abs(wall - mono) <= toleranceMs) return { delta: Math.max(0, wall), drift: 0 };
  return { delta: mono, drift: Math.abs(wall - mono) };
}

function stepWithinRun(
  prev: RawEvent,
  cur: RawEvent,
  toleranceMs: number,
  resumeFollows: boolean,
): Step {
  const wall = cur.at - prev.at;
  const mono = cur.mono - prev.mono;
  if (mono < 0) return wallStep(wall);
  // The monotonic clock stops while the device sleeps: a longer wall gap after a suspend is real.
  if (prev.kind === "suspend" && wall >= mono - toleranceMs)
    return { delta: Math.max(wall, mono), drift: 0 };
  return awakeStep(cur, wall, mono, toleranceMs, resumeFollows);
}

/** The step to `sorted[i]`. It depends only on its two events and the next resume, so dropping
 *  old events never changes later steps. */
function stepTo(sorted: readonly RawEvent[], i: number, toleranceMs: number): Step {
  const prev = sorted[i - 1];
  const cur = sorted[i];
  if (prev.run !== cur.run) return wallStep(cur.at - prev.at);
  return stepWithinRun(prev, cur, toleranceMs, resumeWithin(sorted, i, toleranceMs));
}

const timedEvent = (e: RawEvent, t: number, slept: number | undefined): TimedEvent =>
  slept ? { e, t, slept } : { e, t };

/**
 * Puts events, oldest first, on a monotone timeline: the wall clock is trusted only where the monotonic one agrees, so a clock change makes neither a negative nor an inflated step.
 */
export function normalizeTimes(
  events: readonly RawEvent[],
  toleranceMs = DEFAULT_CLOCK_TOLERANCE_MS,
): { timed: TimedEvent[]; clock: ClockReport } {
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  const timed: TimedEvent[] = sorted.slice(0, 1).map((e) => ({ e, t: e.at }));
  const clock = { adjustments: 0, adjustedMs: 0 };
  for (let i = 1; i < sorted.length; i++) {
    const { delta, drift, slept } = stepTo(sorted, i, toleranceMs);
    if (drift > 0) {
      clock.adjustments++;
      clock.adjustedMs += drift;
    }
    timed.push(timedEvent(sorted[i], timed[i - 1].t + delta, slept));
  }
  return { timed, clock };
}
