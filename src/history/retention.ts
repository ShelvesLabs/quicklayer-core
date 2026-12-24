// The history's retention rules as plain functions over its records: which raw events recovery
// still needs, which sessions fold into daily totals, and what goes when the quota is passed. The
// store only loads, applies and saves.
import type { BuildResult, Session } from "../sessions/sessions";
import type { RawEvent } from "../sessions/events";
import { DAY } from "../shared/time";
import { type Correction, type DailyAggregate, foldIntoDaily } from "./records";

/** The records retention works on. */
export interface Retained {
  readonly stored: Session[];
  readonly daily: DailyAggregate[];
  readonly corrections: Correction[];
}

export interface FoldScope {
  /** Sessions still rebuilt from raw events: folding them would count them twice. */
  readonly rebuilt: ReadonlySet<string>;
  readonly device: string;
  readonly tzOffsetMin: number;
}

export const correctedIds = (sessions: readonly Session[]) =>
  new Set(sessions.filter((s) => s.corrected).map((s) => s.id));

export function applyCorrection(s: Session, c: Correction | undefined): Session {
  if (!c) return s;
  return {
    ...s,
    activeMs: c.activeMs,
    uncertainMs: 0,
    corrected: {
      observedMs: s.activeMs,
      at: c.at,
      ...(s.uncertainMs > 0 && { uncertainMs: s.uncertainMs }),
    },
  };
}

/** Folds up to `count` of the oldest foldable sessions (or all ending before `before`) into daily totals. */
export function foldOldest(
  retained: Retained,
  count: number,
  scope: FoldScope,
  before = Number.POSITIVE_INFINITY,
): { readonly retained: Retained; readonly folded: number } {
  const candidates =
    count <= 0
      ? []
      : retained.stored.filter((s) => !scope.rebuilt.has(s.id) && s.end < before).slice(0, count);
  if (candidates.length === 0) return { retained, folded: 0 };
  const ids = new Set(candidates.map((s) => s.id));
  const byId = new Map(retained.corrections.map((c) => [c.sessionId, c]));
  const folded = candidates.map((s) => applyCorrection(s, byId.get(s.id)));
  const daily = foldIntoDaily(
    retained.daily,
    folded,
    scope.device,
    scope.tzOffsetMin,
    correctedIds(folded),
  );
  return {
    retained: {
      stored: retained.stored.filter((s) => !ids.has(s.id)),
      daily,
      corrections: retained.corrections.filter((c) => !ids.has(c.sessionId)),
    },
    folded: candidates.length,
  };
}

/** Over the quota: fold sessions older than a week, then two days, then all; only then drop the oldest totals. */
export function fitQuota(
  start: Retained,
  sizeOf: (retained: Retained) => number,
  quotaBytes: number,
  now: number,
  scope: FoldScope,
): { readonly retained: Retained; readonly folded: number; readonly deleted: number } {
  let retained = start;
  let folded = 0;
  for (const age of [7 * DAY, 2 * DAY, 0]) {
    if (sizeOf(retained) <= quotaBytes) break;
    const step = foldOldest(retained, retained.stored.length, scope, now - age);
    retained = step.retained;
    folded += step.folded;
  }
  let deleted = 0;
  while (retained.daily.length > 0 && sizeOf(retained) > quotaBytes) {
    const drop = Math.max(1, Math.ceil(retained.daily.length / 10));
    retained = {
      ...retained,
      daily: [...retained.daily].sort((a, b) => a.end - b.end).slice(drop),
    };
    deleted += drop;
  }
  return { retained, folded, deleted };
}

/** The kinds that set the state sessions accrue in: kept before a cut so it starts the same. The
 *  resume tells how long ago the state set in, sleep included. */
const STATE_KINDS: ReadonlySet<string> = new Set(["idle", "focus", "account", "resume"]);

const spanAround = (at: number, spans: BuildResult["spans"]) =>
  spans.find(([origin, last]) => origin < at && at <= last);

/** Moves the cut back to a session's first event until no session has it inside. The order of
 *  the moves does not matter: no move can jump over a point no session holds. */
function outsideSpans(keep: number, spans: BuildResult["spans"]): number {
  let at = keep;
  for (let inside = spanAround(at, spans); inside; inside = spanAround(at, spans)) at = inside[0];
  return at;
}

export interface RawCut {
  readonly built: BuildResult;
  /** Events from here on are recent and stay. */
  readonly cutoff: number;
  /** Sessions finalized by this compaction. */
  readonly finalIds: ReadonlySet<string>;
  readonly nextSeq: number;
}

/**
 * First raw event still needed: the start of any session in progress or recent, moved back
 * so the cut never falls inside a session (a cut there would make its later events look new).
 */
function firstNeeded(raw: readonly RawEvent[], cut: RawCut): number {
  const recent = raw.find((e) => e.at >= cut.cutoff)?.seq ?? Number.POSITIVE_INFINITY;
  const keep = [...cut.built.sessions, ...cut.built.open]
    .filter((s) => !cut.finalIds.has(s.id))
    .reduce((first, s) => Math.min(first, s.originSeq), recent);
  if (keep === Number.POSITIVE_INFINITY) return cut.nextSeq;
  return outsideSpans(keep, cut.built.spans);
}

/** The last event of each state kind before `seq` in the same run: kept so rebuilt sessions start in the same state. */
function stateEventsBefore(raw: readonly RawEvent[], seq: number): Set<number> {
  const first = raw.find((e) => e.seq >= seq);
  if (!first) return new Set();
  const latest = new Map<string, number>();
  for (const e of raw)
    if (e.seq < seq && e.run === first.run && STATE_KINDS.has(e.kind)) latest.set(e.kind, e.seq);
  return new Set(latest.values());
}

/** The raw events recovery still needs after a compaction. */
export function rawToKeep(raw: readonly RawEvent[], cut: RawCut): RawEvent[] {
  const keepFrom = firstNeeded(raw, cut);
  const state = stateEventsBefore(raw, keepFrom);
  return raw.filter((e) => e.seq >= keepFrom || state.has(e.seq));
}

type Sample = Extract<RawEvent, { kind: "battery" }>;

const isSample = (e: RawEvent): e is Sample => e.kind === "battery";

const sameMoment = (a: RawEvent, b: RawEvent) =>
  a.run === b.run && a.at === b.at && a.mono === b.mono;

/** A checkpoint followed by the battery sample of its own moment, which tells as much. */
const sampledCheckpoint = (e: RawEvent, next: RawEvent | undefined) =>
  e.kind === "checkpoint" && next !== undefined && isSample(next) && sameMoment(e, next);

// Below this the two clocks agree: the device neither slept nor had its clock changed.
const STEADY_MS = 500;

const steady = (a: RawEvent, b: RawEvent) =>
  a.run === b.run &&
  b.at >= a.at &&
  b.mono >= a.mono &&
  Math.abs(b.at - a.at - (b.mono - a.mono)) < STEADY_MS;

/** Off power the level does not rise from `a` to `b`, or both are on power. */
const sameUse = (a: Sample, b: Sample) =>
  a.charging === b.charging && (a.charging || b.level <= a.level);

/** Two checkpoints, or two samples telling the same use, with the device awake in between. */
function agree(a: RawEvent, b: RawEvent): boolean {
  if (!steady(a, b)) return false;
  if (isSample(a) && isSample(b)) return sameUse(a, b);
  return a.kind === "checkpoint" && b.kind === "checkpoint";
}

const between = (before: RawEvent | undefined, e: RawEvent, after: RawEvent | undefined) =>
  before !== undefined &&
  after !== undefined &&
  agree(before, e) &&
  agree(e, after) &&
  agree(before, after);

/**
 * The raw events sessions are built from, without the ones that change nothing in them: a
 * checkpoint its battery sample stands for, and a checkpoint or sample between two that agree
 * with it and with each other.
 */
export function withoutSpare(raw: readonly RawEvent[]): RawEvent[] {
  const sampled = raw.filter((e, i) => !sampledCheckpoint(e, raw[i + 1]));
  const kept: RawEvent[] = [];
  sampled.forEach((e, i) => {
    if (!between(kept.at(-1), e, sampled[i + 1])) kept.push(e);
  });
  return kept;
}

/** Daily totals still inside the aggregate retention. */
export const unexpired = (daily: readonly DailyAggregate[], now: number, aggregateDays: number) =>
  daily.filter((d) => d.end >= now - aggregateDays * DAY);
