// The history's retention rules as plain functions over its records: which raw events recovery
// still needs, which sessions fold into daily totals, and what goes when the quota is passed. The
// store only loads, applies and saves.
import type { BuildResult, Session } from "../sessions/sessions";
import type { RawEvent } from "../sessions/events";
import { DAY } from "../shared/time";
import { applyCorrection, correctedIds } from "./corrections";
import { addMark, exportId, fullId, markOf } from "./ids";
import { type Correction, type DailyAggregate, foldIntoDaily, mergeSessions } from "./records";
import { livingRevisions, type Revision, type Unit, unitsOf } from "./revisions";

/** The records retention works on. */
export interface Retained {
  readonly stored: Session[];
  readonly daily: DailyAggregate[];
  readonly corrections: Correction[];
  readonly revisions: readonly Revision[];
  /** Marks of sessions no file brings back: folded other than as observed, or removed. */
  readonly retired: ReadonlySet<string>;
}

export interface FoldScope {
  /** Sessions still rebuilt from raw events: folding them would count them twice. */
  readonly live: readonly Session[];
  readonly device: string;
  readonly tzOffsetMin: number;
}

/** The finished sessions as they read, those still rebuilt from raw events among them. */
export const unitsIn = (retained: Retained, { live, device }: FoldScope): Unit[] => {
  const sessions = live.length > 0 ? mergeSessions(retained.stored, live) : retained.stored;
  return unitsOf({ ...retained, sessions }, device);
};

const ordered = (sessions: Session[]) =>
  sessions.sort((x, y) => x.start - y.start || x.id.localeCompare(y.id));

/** The sessions as they read, oldest first, and the ones taken out. */
export function readSessions(retained: Retained, scope: FoldScope) {
  if (retained.revisions.length === 0) return { sessions: observedIn(retained), excluded: [] };
  const units = unitsIn(retained, scope);
  return {
    sessions: ordered(units.flatMap((unit) => unit.sessions)),
    excluded: ordered(units.flatMap((unit) => unit.excluded)),
  };
}

/** The sessions as observed, with only their time corrected. */
export function observedIn({ stored, corrections }: Retained): Session[] {
  const byId = new Map(corrections.map((c) => [c.sessionId, c]));
  return stored.map((s) => applyCorrection(s, byId.get(s.id)));
}

const endOf = (r: Revision) => ("cut" in r ? r.cut : "end" in r ? r.end : undefined);

/** Whether anything may have ended before an instant: most often nothing did. */
const mayEndBefore = (at: number, { stored, revisions }: Retained) =>
  stored.some((s) => s.end < at) || revisions.some((r) => (endOf(r) ?? at) < at);

/** The records without the sessions of `gone`; the marks of the ones that read other than as
 *  observed stay, so that a file with them as they were adds nothing. */
export function without(
  retained: Retained,
  gone: readonly Unit[],
  { live, device }: FoldScope,
): Retained {
  const ids = new Set(gone.flatMap((unit) => unit.roots));
  const stays = (id: string) => !ids.has(fullId(id, device));
  const stored = retained.stored.filter((s) => stays(exportId(s, device)));
  const corrections = retained.corrections.filter((c) => stays(c.sessionId));
  const changed = gone.filter((unit) => unit.changed).flatMap((unit) => unit.roots);
  if (retained.revisions.length + changed.length === 0) return { ...retained, stored, corrections };
  const byId = new Map([...retained.stored, ...live].map((s) => [exportId(s, device), s]));
  const retired = new Set(retained.retired);
  for (const id of changed) {
    const s = byId.get(id);
    if (s) addMark(retired, s, device);
    else retired.add(markOf(id));
  }
  const left = [...stored, ...live].map((s) => exportId(s, device));
  return {
    ...retained,
    stored,
    corrections,
    revisions: livingRevisions(retained.revisions, left, retired),
    retired,
  };
}

/** Folds up to `count` of the oldest foldable sessions (or all ending before `before`) into daily
 *  totals, as they read now. */
export function foldOldest(
  retained: Retained,
  count: number,
  scope: FoldScope,
  before = Number.POSITIVE_INFINITY,
): { readonly retained: Retained; readonly folded: number } {
  if (count <= 0 || !mayEndBefore(before, retained)) return { retained, folded: 0 };
  const rebuilt = new Set(scope.live.map((s) => exportId(s, scope.device)));
  const gone = unitsIn(retained, scope)
    .filter((unit) => unit.end < before && !unit.roots.some((id) => rebuilt.has(id)))
    .slice(0, count);
  if (gone.length === 0) return { retained, folded: 0 };
  const folded = gone.flatMap((unit) => unit.sessions);
  const daily = foldIntoDaily(
    retained.daily,
    folded,
    scope.device,
    scope.tzOffsetMin,
    correctedIds(folded),
  );
  return { retained: { ...without(retained, gone, scope), daily }, folded: folded.length };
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
    const step = foldOldest(retained, Number.POSITIVE_INFINITY, scope, now - age);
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
const STATE_KINDS: ReadonlySet<string> = new Set(["idle", "input", "focus", "account", "resume"]);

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
type Reading = Extract<RawEvent, { kind: "power" }>;

const isSample = (e: RawEvent): e is Sample => e.kind === "battery";
const isReading = (e: RawEvent): e is Reading => e.kind === "power";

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

/** Whether the clocks go on together through an event, whatever stands beside it. */
const smooth = (before: RawEvent, e: RawEvent, after: RawEvent) =>
  steady(before, e) && steady(e, after) && steady(before, after);

// A checkpoint has one reading beside it, and changes of supply come one at a time.
const MOST_READINGS = 4;

/** The next event that is no power reading: a reading weighs on nothing but the stretches. */
const nextPast = (raw: readonly RawEvent[], i: number) =>
  raw.slice(i + 1, i + 1 + MOST_READINGS).find((e) => !isReading(e));

/**
 * The raw events sessions are built from, without the ones that change nothing in them: a
 * checkpoint its battery sample stands for, and a checkpoint or sample between two that agree
 * with it and with each other.
 */
export function withoutSpare(raw: readonly RawEvent[]): RawEvent[] {
  const sampled = raw.filter((e, i) => !sampledCheckpoint(e, raw[i + 1]));
  const kept: RawEvent[] = [];
  let last: RawEvent | undefined;
  sampled.forEach((e, i) => {
    const spare =
      between(last, e, nextPast(sampled, i)) && smooth(kept[kept.length - 1], e, sampled[i + 1]);
    if (spare) return;
    kept.push(e);
    if (!isReading(e)) last = e;
  });
  return kept;
}

/** The events without the `count` oldest power readings, or all of them when fewer. The oldest go
 *  first so none is missing between two that stay, where a change of supply would go unseen. */
export function withoutReadings(raw: readonly RawEvent[], count: number): RawEvent[] {
  let left = count;
  return raw.filter((e) => !isReading(e) || left-- <= 0);
}

/** Daily totals still inside the aggregate retention. */
export const unexpired = (daily: readonly DailyAggregate[], now: number, aggregateDays: number) =>
  daily.filter((d) => d.end >= now - aggregateDays * DAY);
