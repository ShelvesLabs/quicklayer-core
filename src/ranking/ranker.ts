// Context ranker. The weights are a starting proposal, not a measured result.
import type { Evidence } from "../explanation/explain";
import { continues, type DailyAggregate } from "../history/records";
import type { Session } from "../sessions/sessions";
import { clamp, DAY, dayIndex, HOUR, MINUTE } from "../shared/time";

/** How much each part of the score counts. Only the proportions matter: they are normalized. */
export interface RankerWeights {
  /** How lately the game was played. */
  readonly recency: number;
  /** How many different days it was played. */
  readonly repeatDays: number;
  /** How long it was played this week. */
  readonly duration: number;
  /** How often it was picked up again. */
  readonly continuity: number;
}

/** The weights used by default: recency 0.4, repeated days 0.3, time 0.2, continuity 0.1. */
export const DEFAULT_WEIGHTS: RankerWeights = {
  recency: 0.4,
  repeatDays: 0.3,
  duration: 0.2,
  continuity: 0.1,
};

/** What shapes the ranking. */
export interface RankerOptions {
  /** The score's weights. */
  readonly weights: RankerWeights;
  /** Most cards returned. */
  readonly maxCards: number;
  /** Whether the running game's card comes first. */
  readonly showCurrent: boolean;
  /** Games never given a card, by app id. */
  readonly hidden: readonly number[];
  /** The lowest score, from 0 to 1, a card needs. */
  readonly minScore: number;
  /** Evidence needed in 30 days: this many sessions and this much active time... */
  readonly minSessions: number;
  /** Active time needed in 30 days, in ms. */
  readonly minActiveMs: number;
  /** One session this long is evidence enough alone, in ms. */
  readonly singleSessionMs: number;
  /** The most one day adds to a game's time, in ms. */
  readonly dailyCapMs: number;
  /** The time after which a game's recency halves, in ms. */
  readonly recencyHalfLifeMs: number;
  /** Coming back within this gap after the previous session counts as continuity. */
  readonly continuityGapMs: number;
  /** Most games ranked; the ones played longest ago are left out. */
  readonly maxGames: number;
  /** The user's time zone offset in minutes (the client's meaning), for calendar days. */
  readonly tzOffsetMin: number;
}

/**
 * The options used when none are given: up to six cards, a 0.3 minimum score, at least two sessions and 30 minutes in 30 days.
 */
export const DEFAULT_RANKER_OPTIONS: RankerOptions = {
  weights: DEFAULT_WEIGHTS,
  // The largest capacity of the card layouts (the grid of six); smaller ones show a prefix.
  maxCards: 6,
  showCurrent: true,
  hidden: [],
  minScore: 0.3,
  minSessions: 2,
  minActiveMs: 30 * MINUTE,
  singleSessionMs: 60 * MINUTE,
  dailyCapMs: 4 * HOUR,
  recencyHalfLifeMs: 3 * DAY,
  continuityGapMs: 2 * DAY,
  maxGames: 200,
  tzOffsetMin: 0,
};

/** One game's play in the last 7 and 30 days, as the score reads it. */
export interface GameAggregate {
  /** The game's app id. */
  readonly appId: number;
  /** The game's name, when known. */
  readonly name?: string;
  /** When it was last played, in ms since the epoch. */
  readonly lastSeen: number;
  /** Sessions in the last 7 days. */
  readonly sessions7: number;
  /** Sessions in the last 30 days. */
  readonly sessions30: number;
  /** Days played in the last 7. */
  readonly days7: number;
  /** Days played in the last 30. */
  readonly days30: number;
  /** Active time in the last 7 days, in ms. */
  readonly activeMs7: number;
  /** Active time in the last 30 days, in ms. */
  readonly activeMs30: number;
  /** The longest session in the last 30 days, in ms. */
  readonly longestMs30: number;
  /** Sessions in 7 days that continued the game (after a sleep, or soon after the previous one). */
  readonly resumes7: number;
}

/** The four parts of a score, each from 0 to 1. */
export interface ScoreParts {
  /** How lately it was played. */
  readonly recency: number;
  /** How many days it was played. */
  readonly repeatDays: number;
  /** How long it was played this week. */
  readonly duration: number;
  /** How often it was picked up again. */
  readonly continuity: number;
}

/** A card's kind for its icon. `achievement` is reserved for a later kind of card: never produced. */
export type CardType = "current" | "recent" | "streak" | "resume" | "achievement";

/** A game offered as context, with why. */
export interface ContextCard {
  /** `current` for the running game; `context` for the others. */
  readonly kind: "current" | "context";
  /** The icon's kind. */
  readonly type: CardType;
  /** The game's app id. */
  readonly appId: number;
  /** The game's name, when known. */
  readonly name?: string;
  /** From 0 to 1; the cards come sorted by it. */
  readonly score: number;
  /** The score's parts; absent on the current card. */
  readonly parts?: ScoreParts;
  /** `high` when the evidence is plentiful, `medium` otherwise. */
  readonly confidence: "high" | "medium";
  /** The facts the card's reason is written from. */
  readonly evidence: readonly Evidence[];
  /** The current session's place among the game's sessions this week (current card only). The
   *  reason text comes from `evidence` and `place`, through `explain` in the active language. */
  readonly place?: number;
}

/**
 * Why there are no cards: `no-data` for an empty history, `thin-evidence` for play too little to say anything.
 */
export type EmptyReason = "no-data" | "thin-evidence";

/** The cards, or why there are none. */
export interface RankResult {
  /** At most `maxCards`, best first. */
  readonly cards: ContextCard[];
  /** Set only when `cards` is empty. */
  readonly empty?: EmptyReason;
  /** Games looked at. */
  readonly considered: number;
  /** Games left out for too little evidence or a low score. */
  readonly suppressed: number;
}

/** The history the ranking reads. */
export interface RankInput {
  /** Finished sessions. */
  readonly sessions: readonly Session[];
  /** Older sessions folded into one record per game and day (storage quota). */
  readonly daily?: readonly DailyAggregate[];
  /** Sessions running now. */
  readonly open: readonly Session[];
  /** The time to rank at, in ms since the epoch. */
  readonly now: number;
}

interface Acc {
  appId: number;
  name?: string;
  lastSeen: number;
  sessions7: number;
  sessions30: number;
  days7: Set<number>;
  days30: Set<number>;
  perDay: Map<number, number>;
  longest: number;
  resumes7: number;
  prevEnd: number | null;
}

/** A session, or a daily aggregate of older sessions: what the aggregates are built from. */
interface Entry {
  readonly appId: number;
  readonly name?: string;
  readonly start: number;
  readonly end: number;
  readonly count: number;
  readonly activeMs: number;
  readonly longestMs: number;
  /** How many of its sessions continued the game, given the end of the previous entry. */
  continued(prevEnd: number | null, gapMs: number): number;
}

function fromSession(s: Session): Entry {
  return {
    appId: s.appId,
    name: s.name,
    start: s.start,
    end: s.end,
    count: 1,
    activeMs: s.activeMs,
    longestMs: s.activeMs,
    continued: (prevEnd, gapMs) => (continues(s, prevEnd, gapMs) ? 1 : 0),
  };
}

function fromDaily(d: DailyAggregate): Entry {
  return {
    appId: d.appId,
    name: d.name,
    start: d.start,
    end: d.end,
    count: d.sessions,
    activeMs: d.activeMs,
    longestMs: d.longestMs,
    continued: () => d.continued,
  };
}

function newAcc(e: Entry): Acc {
  return {
    appId: e.appId,
    name: e.name,
    lastSeen: e.end,
    sessions7: 0,
    sessions30: 0,
    days7: new Set(),
    days30: new Set(),
    perDay: new Map(),
    longest: 0,
    resumes7: 0,
    prevEnd: null,
  };
}

function addEntry(a: Acc, e: Entry, now: number, o: RankerOptions): void {
  const day = dayIndex(e.start, o.tzOffsetMin);
  a.name ??= e.name;
  a.lastSeen = Math.max(a.lastSeen, e.end);
  a.sessions30 += e.count;
  a.days30.add(day);
  a.perDay.set(day, (a.perDay.get(day) ?? 0) + e.activeMs);
  a.longest = Math.max(a.longest, e.longestMs);
  if (e.end >= now - 7 * DAY) {
    a.sessions7 += e.count;
    a.days7.add(day);
    a.resumes7 += e.continued(a.prevEnd, o.continuityGapMs);
  }
  a.prevEnd = e.end;
}

const named = (name: string | undefined) => (name !== undefined ? { name } : {});

function capped(perDay: Map<number, number>, fromDay: number, cap: number): number {
  let total = 0;
  for (const [day, ms] of perDay) if (day >= fromDay) total += Math.min(ms, cap);
  return total;
}

/** Per-game aggregates over the last 30 days, from sessions and daily aggregates of older sessions. */
export function aggregate(
  sessions: readonly Session[],
  now: number,
  options: Partial<RankerOptions> = {},
  daily: readonly DailyAggregate[] = [],
): GameAggregate[] {
  const o = { ...DEFAULT_RANKER_OPTIONS, ...options };
  const accs = new Map<number, Acc>();
  const entries = [...daily.map(fromDaily), ...sessions.map(fromSession)].sort(
    (x, y) => x.start - y.start,
  );
  for (const e of entries) {
    if (e.end < now - 30 * DAY || e.start > now) continue;
    const a = accs.get(e.appId) ?? newAcc(e);
    accs.set(e.appId, a);
    addEntry(a, e, now, o);
  }
  const weekStart = dayIndex(now - 6 * DAY, o.tzOffsetMin);
  const monthStart = dayIndex(now - 29 * DAY, o.tzOffsetMin);
  return [...accs.values()]
    .sort((x, y) => y.lastSeen - x.lastSeen)
    .slice(0, o.maxGames)
    .map((a) => ({
      appId: a.appId,
      ...named(a.name),
      lastSeen: a.lastSeen,
      sessions7: a.sessions7,
      sessions30: a.sessions30,
      days7: a.days7.size,
      days30: a.days30.size,
      activeMs7: capped(a.perDay, weekStart, o.dailyCapMs),
      activeMs30: capped(a.perDay, monthStart, o.dailyCapMs),
      longestMs30: a.longest,
      resumes7: a.resumes7,
    }));
}

function normalizedWeights(w: RankerWeights): RankerWeights {
  const sum = Math.max(
    1e-9,
    Math.max(0, w.recency) +
      Math.max(0, w.repeatDays) +
      Math.max(0, w.duration) +
      Math.max(0, w.continuity),
  );
  return {
    recency: Math.max(0, w.recency) / sum,
    repeatDays: Math.max(0, w.repeatDays) / sum,
    duration: Math.max(0, w.duration) / sum,
    continuity: Math.max(0, w.continuity) / sum,
  };
}

/** A game's four score parts at `now`. */
export function scoreParts(g: GameAggregate, now: number, o: RankerOptions): ScoreParts {
  const age = Math.max(0, now - g.lastSeen);
  return {
    recency: clamp(0.5 ** (age / o.recencyHalfLifeMs), 0, 1),
    repeatDays: clamp(0.7 * Math.min(1, g.days7 / 4) + 0.3 * Math.min(1, g.days30 / 12), 0, 1),
    duration: clamp(g.activeMs7 / (6 * HOUR), 0, 1),
    continuity: clamp(g.resumes7 / 3, 0, 1),
  };
}

/** The weighted score of the parts, from 0 to 1. */
export function score(parts: ScoreParts, weights: RankerWeights): number {
  const w = normalizedWeights(weights);
  return clamp(
    parts.recency * w.recency +
      parts.repeatDays * w.repeatDays +
      parts.duration * w.duration +
      parts.continuity * w.continuity,
    0,
    1,
  );
}

function enoughEvidence(g: GameAggregate, o: RankerOptions): boolean {
  return (
    (g.sessions30 >= o.minSessions && g.activeMs30 >= o.minActiveMs) ||
    g.longestMs30 >= o.singleSessionMs
  );
}

/** Calendar days between the last session and now (0 = today). */
function daysAgo(g: GameAggregate, now: number, o: RankerOptions): number {
  return Math.max(0, dayIndex(now, o.tzOffsetMin) - dayIndex(g.lastSeen, o.tzOffsetMin));
}

/** The type a card's evidence says: picked up again, recurring play this week, or plain recency. */
export function cardType(kind: ContextCard["kind"], evidence: readonly Evidence[]): CardType {
  if (kind === "current") return "current";
  if (evidence.some((e) => e.kind === "resumed")) return "resume";
  if (evidence.some((e) => e.kind === "sessions-week" || e.kind === "days-week")) return "streak";
  return "recent";
}

/** The one or two facts a context card's reason is built from. */
export function evidenceFor(g: GameAggregate, now: number, o: RankerOptions): Evidence[] {
  const first: Evidence =
    g.sessions7 >= 2
      ? { kind: "sessions-week", count: g.sessions7 }
      : { kind: "last-played", daysAgo: daysAgo(g, now, o) };
  const second = secondEvidence(g, first);
  return second ? [first, second] : [first];
}

/** The week's time, the game picked up again, or the days played: the first that holds. */
function secondEvidence(g: GameAggregate, first: Evidence): Evidence | null {
  if (g.activeMs7 >= HOUR) return { kind: "time-week", ms: g.activeMs7 };
  if (g.resumes7 >= 2) return { kind: "resumed", count: g.resumes7 };
  if (g.days7 >= 2 && first.kind !== "sessions-week") return { kind: "days-week", count: g.days7 };
  return null;
}

function currentCard(
  open: readonly Session[],
  aggregates: readonly GameAggregate[],
): ContextCard | null {
  const s = [...open].sort((a, b) => b.start - a.start)[0];
  if (!s) return null;
  const current = currentEvidence(s);
  const evidence: Evidence[] = [current];
  const g = aggregates.find((a) => a.appId === s.appId);
  const weekSession = (g?.sessions7 ?? 0) + 1;
  return {
    kind: "current",
    type: "current",
    appId: s.appId,
    ...named(s.name),
    score: 1,
    confidence: current.uncertain ? "medium" : "high",
    evidence,
    place: weekSession,
  };
}

/** The running session's time; unknown when capture began after it, about when partly uncertain. */
function currentEvidence(s: Session): Evidence & { kind: "current" } {
  const startUncertain = s.flags.startUncertain === true;
  const uncertain = startUncertain || s.uncertainMs * 2 > s.activeMs;
  return { kind: "current", ms: startUncertain ? null : s.activeMs, uncertain };
}

const nameKey = (name: string | undefined): string | null =>
  name ? name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") || null : null;

interface Candidate {
  readonly g: GameAggregate;
  readonly parts: ScoreParts;
  readonly score: number;
}

function candidates(
  aggregates: readonly GameAggregate[],
  taken: ReadonlySet<number>,
  now: number,
  o: RankerOptions,
): Candidate[] {
  return aggregates
    .filter((g) => !taken.has(g.appId))
    .map((g) => {
      const parts = scoreParts(g, now, o);
      return { g, parts, score: score(parts, o.weights) };
    })
    .sort((a, b) => b.score - a.score || b.g.lastSeen - a.g.lastSeen || a.g.appId - b.g.appId);
}

function contextCard(c: Candidate, now: number, o: RankerOptions): ContextCard {
  const evidence = evidenceFor(c.g, now, o);
  const confidence = c.g.sessions30 >= 4 && c.g.days7 >= 2 ? "high" : "medium";
  return {
    kind: "context",
    type: cardType("context", evidence),
    appId: c.g.appId,
    ...named(c.g.name),
    score: c.score,
    parts: c.parts,
    confidence,
    evidence,
  };
}

/** Fills the remaining places; returns how many candidates were below the thresholds. */
function fill(
  cards: ContextCard[],
  list: readonly Candidate[],
  now: number,
  o: RankerOptions,
): number {
  const names = new Set(cards.map((c) => nameKey(c.name)).filter((k): k is string => k !== null));
  const passing = list.filter((c) => c.score >= o.minScore && enoughEvidence(c.g, o));
  for (const c of passing) {
    if (cards.length >= o.maxCards || !claimName(nameKey(c.g.name), names)) continue;
    cards.push(contextCard(c, now, o));
  }
  return list.length - passing.length;
}

/** Takes a card's name for it; false when another card already has a name that reads the same. */
function claimName(key: string | null, names: Set<string>): boolean {
  if (key === null) return true;
  if (names.has(key)) return false;
  names.add(key);
  return true;
}

/** The running game's card, unless it is turned off or the game is hidden. */
function leading(input: RankInput, aggregates: readonly GameAggregate[], o: RankerOptions) {
  const current = o.showCurrent && o.maxCards > 0 ? currentCard(input.open, aggregates) : null;
  return current && !o.hidden.includes(current.appId) ? [current] : [];
}

/** Ranks the history into at most `maxCards` cards, or an empty state when evidence is thin. */
export function rank(input: RankInput, options: Partial<RankerOptions> = {}): RankResult {
  const o = { ...DEFAULT_RANKER_OPTIONS, ...options };
  const aggregates = aggregate(input.sessions, input.now, o, input.daily);
  const cards = leading(input, aggregates, o);
  const hidden = new Set(o.hidden);
  const suppressed = fill(
    cards,
    candidates(aggregates, new Set([...hidden, ...cards.map((c) => c.appId)]), input.now, o),
    input.now,
    o,
  );
  const result = { cards, considered: aggregates.length, suppressed };
  if (cards.length > 0) return result;
  return {
    ...result,
    empty: aggregates.length === 0 ? ("no-data" as const) : ("thin-evidence" as const),
  };
}
