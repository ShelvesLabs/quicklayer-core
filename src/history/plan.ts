// What an import from elsewhere brings, whatever it was read from: checked as a whole, matched
// against the history and only then stored. Pure.
import { isAppId, isHexId } from "../sessions/events";
import { DEFAULT_BUILDER_OPTIONS, type Session, type SessionFlags } from "../sessions/sessions";
import { DAY, HOUR, SECOND } from "../shared/time";
import type { ExportFile } from "./import";
import { type DailyAggregate, isObject } from "./records";

/** The most sessions, days and totals one plan holds. */
export const MAX_PLAN_ITEMS = 50_000;

/**
 * Why an item of a source stays out: a field did not check, it had not ended, it ends after now, or
 * it is older than the history keeps.
 * @since 0.3.0
 */
export type LeftOutReason = "malformed" | "unfinished" | "future" | "too-old";

/**
 * Items of a source that stay out, by reason.
 * @since 0.3.0
 */
export interface LeftOut {
  /** Why. */
  readonly reason: LeftOutReason;
  /** How many. */
  readonly count: number;
}

/**
 * Whose play an item of a plan is.
 * @since 0.3.0
 */
export interface PlannedGame {
  /** The game's app id, or null while nobody said which game this is: see {@link linkGames}. */
  readonly appId: number | null;
  /** The game's name, when known; an item with no app id has to have one. */
  readonly name?: string;
  /** The account's id in this history, when known. */
  readonly account?: string;
}

/**
 * One session a plan brings.
 * @since 0.3.0
 */
export interface PlannedSession extends PlannedGame {
  /** Its id where it came from, when it has one there. */
  readonly id?: string;
  /** The device it was played on, in the source's own words, when it tells devices apart. */
  readonly device?: string;
  /** When it started, in ms since the epoch. */
  readonly start: number;
  /** When it ended, in ms since the epoch; after `start`. */
  readonly end: number;
  /** The time played, in ms: no more than the session lasted. */
  readonly activeMs: number;
  /** Where its time is an estimate. */
  readonly flags?: SessionFlags;
}

/**
 * One game's play of one day, from a source that keeps no sessions. A day still going is better
 * left for later: once stored, a day of an import does not grow.
 * @since 0.3.0
 */
export interface PlannedDay extends PlannedGame {
  /** The device it was played on, in the source's own words, when it tells devices apart. */
  readonly device?: string;
  /** The local calendar day (`dayIndex`). */
  readonly day: number;
  /** The first start, in ms since the epoch, or the day's when unknown. */
  readonly start: number;
  /** The last end, in ms since the epoch, or the day's when unknown; after `start`. */
  readonly end: number;
  /** Sessions played, at least one. */
  readonly sessions: number;
  /** The time played, in ms. */
  readonly activeMs: number;
}

/**
 * A game's total with no date. It can be negative, where a source keeps corrections as totals.
 * It is kept apart from every session, as the game's earlier time.
 * @since 0.3.0
 */
export interface PlannedTotal extends PlannedGame {
  /** The time, in ms. */
  readonly activeMs: number;
}

/**
 * Everything one import brings.
 * @since 0.3.0
 */
export interface ImportPlan {
  /** The source's id: lower case letters, digits, `.`, `_` and `-`, up to 64. What it brings is
   *  told apart by it, so the same source always gives the same one. */
  readonly origin: string;
  /** Its sessions. */
  readonly sessions: readonly PlannedSession[];
  /** Its days without sessions. */
  readonly days: readonly PlannedDay[];
  /** Its totals without a date. */
  readonly totals: readonly PlannedTotal[];
  /** What the reader of the source could not take. */
  readonly leftOut: readonly LeftOut[];
  /** When the source's data was taken, in ms since the epoch; the import's time when left out.
   *  Of two totals of one source, account and game the later stays. */
  readonly takenAt?: number;
}

/**
 * Why a plan is not used at all: its `origin` is not one, it holds more than
 * {@link MAX_PLAN_ITEMS}, or the history has no room to keep what it adds beside what it has.
 * @since 0.3.0
 */
export type PlanRefusal = "bad-origin" | "too-many" | "too-large";

const ORIGIN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** True for a text that names an import's source. */
export const isOrigin = (v: unknown): v is string => typeof v === "string" && ORIGIN.test(v);

/** Links the games of a plan to app ids, by the names given; an item that has its app id keeps it. */
export function linkGames(plan: ImportPlan, links: ReadonlyMap<string, number>): ImportPlan {
  const linked = <T extends PlannedGame>(items: readonly T[]) =>
    items.map((item) =>
      isObject(item) ? { ...item, appId: item.appId ?? links.get(item.name ?? "") ?? null } : item,
    );
  return {
    ...plan,
    sessions: linked(plan.sessions),
    days: linked(plan.days),
    totals: linked(plan.totals),
  };
}

const PRIME = 0x01000193;

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), PRIME);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** The device an import's play is kept under: its own, so its days never mix with recorded ones
 *  and its entries are the same on every device it reaches. */
export function originDevice(origin: string, device = ""): string {
  return [0, 1, 2, 3].map((part) => hash(`${part}/${origin}/${device}`)).join("");
}

const MAX_ACTIVE_MS = DEFAULT_BUILDER_OPTIONS.maxSessionMs;
const MAX_ID = 200;
const MAX_NAME = 500;
/** One a minute, all day. */
const MAX_SESSIONS_A_DAY = 1440;
/** From a day's first start to the end of a session that went on past midnight. */
const MAX_DAY_SPAN = 3 * DAY;
/** The most time a total holds, either way. */
export const MAX_TOTAL_MS = 1_000_000 * HOUR;
/** How far from UTC a clock can be. */
const WEST = 12 * HOUR;
const EAST = 14 * HOUR;

const FLAGS = ["capped", "clockAdjusted", "startUncertain", "endUncertain", "suspendUncertain"];

const flagsOf = (flags: SessionFlags | undefined): SessionFlags =>
  Object.fromEntries(
    Object.entries(flags ?? {}).filter(([k, v]) => v === true && FLAGS.includes(k)),
  );

const isWhole = (v: number) => Number.isSafeInteger(v) && v >= 0;

const isTextUpTo = (max: number) => (v: unknown) =>
  v === undefined || (typeof v === "string" && v.length <= max);
const isName = isTextUpTo(MAX_NAME);
const isId = isTextUpTo(MAX_ID);

// A reader of another file made the items: whatever it got wrong stops here.
const isGame = (item: PlannedGame) =>
  isObject(item) &&
  (item.appId === null ? Boolean(item.name) : isAppId(item.appId)) &&
  isName(item.name) &&
  (item.account === undefined || isHexId(item.account));

const isSpan = (item: PlannedSession | PlannedDay) =>
  isWhole(item.start) && isWhole(item.end) && item.start < item.end && isWhole(item.activeMs);

// A second of slack: a source may round the time played and the instants apart.
const isPlay = (item: PlannedSession | PlannedDay, rounded: number) =>
  isGame(item) &&
  isSpan(item) &&
  item.activeMs <= item.end - item.start + rounded * SECOND &&
  isId(item.device);

const isPlannedSession = (s: PlannedSession) => isPlay(s, 1) && s.id !== "" && isId(s.id);

/** Whether `day` is the one `start` falls on in some time zone. */
const isDayOf = (day: number, start: number) =>
  Number.isSafeInteger(day) &&
  day >= Math.floor((start - WEST) / DAY) &&
  day <= Math.floor((start + EAST) / DAY);

const isPlannedDay = (d: PlannedDay) =>
  isGame(d) &&
  isWhole(d.sessions) &&
  d.sessions > 0 &&
  d.sessions <= MAX_SESSIONS_A_DAY &&
  isPlay(d, d.sessions) &&
  d.end - d.start <= MAX_DAY_SPAN &&
  isDayOf(d.day, d.start);

const isTotal = (t: PlannedTotal) =>
  isGame(t) && Number.isSafeInteger(t.activeMs) && Math.abs(t.activeMs) <= MAX_TOTAL_MS;

type Known<T extends PlannedGame> = T & { readonly appId: number };

const whose = (item: Known<PlannedGame>) => ({
  appId: item.appId,
  ...(item.name ? { name: item.name } : {}),
  ...(item.account ? { account: item.account } : {}),
});

/** A session with no id of its own is known by what it is. */
const idOf = (s: Known<PlannedSession>) =>
  s.id === undefined ? `${s.account ?? "none"}/${s.appId}/${s.start}/${s.activeMs}` : `id:${s.id}`;

function sessionOf(s: Known<PlannedSession>, origin: string): Session {
  const device = originDevice(origin, s.device);
  const capped = s.activeMs > MAX_ACTIVE_MS;
  return {
    id: `${device}/${idOf(s)}`,
    ...whose(s),
    device,
    origin,
    start: s.start,
    end: s.end,
    activeMs: Math.min(s.activeMs, MAX_ACTIVE_MS),
    idleMs: 0,
    uncertainMs: 0,
    interruptions: 0,
    restarts: 0,
    resumed: false,
    endReason: "stop",
    flags: { ...flagsOf(s.flags), ...(capped && { capped }) },
    firstSeq: 0,
    lastSeq: 0,
    originSeq: 0,
  };
}

const dailyOf = (d: Known<PlannedDay>, origin: string): DailyAggregate => ({
  ...whose(d),
  day: d.day,
  device: originDevice(origin, d.device),
  origin,
  start: d.start,
  end: d.end,
  sessions: d.sessions,
  activeMs: d.activeMs,
  longestMs: Math.round(d.activeMs / d.sessions),
  continued: 0,
});

/** A plan's items as the history would hold them, and what it leaves aside. */
export interface ReadPlan {
  readonly file: Pick<ExportFile, "sessions" | "daily">;
  readonly unlinked: readonly (PlannedSession | PlannedDay)[];
  readonly totals: readonly PlannedTotal[];
  readonly leftOut: readonly LeftOut[];
}

function refusalOf(plan: ImportPlan): PlanRefusal | null {
  if (!isOrigin(plan.origin)) return "bad-origin";
  const items = plan.sessions.length + plan.days.length + plan.totals.length;
  return items > MAX_PLAN_ITEMS ? "too-many" : null;
}

const isKnown = <T extends PlannedGame>(item: T): item is Known<T> => item.appId !== null;

/** Checks every item; one that fails is left out and counted, never repaired. */
export function readPlan(plan: ImportPlan, now: number): ReadPlan | PlanRefusal {
  const refused = refusalOf(plan);
  if (refused) return refused;
  const sessions = plan.sessions.filter(isPlannedSession);
  const days = plan.days.filter(isPlannedDay);
  const totals = plan.totals.filter(isTotal);
  const wrong = plan.sessions.length + plan.days.length + plan.totals.length;
  const past = <T extends PlannedSession | PlannedDay>(items: readonly T[]) =>
    items.filter((item) => item.end <= now);
  const [pastSessions, pastDays] = [past(sessions), past(days)];
  const ahead = sessions.length + days.length - pastSessions.length - pastDays.length;
  return {
    file: {
      sessions: pastSessions.filter(isKnown).map((s) => ({ session: sessionOf(s, plan.origin) })),
      daily: pastDays.filter(isKnown).map((d) => dailyOf(d, plan.origin)),
    },
    unlinked: [...pastSessions, ...pastDays].filter((item) => !isKnown(item)),
    totals,
    leftOut: [
      ...plan.leftOut,
      { reason: "malformed", count: wrong - sessions.length - days.length - totals.length },
      { reason: "future", count: ahead },
    ],
  };
}
