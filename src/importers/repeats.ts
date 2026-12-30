// A source's file read again. The history adds nothing twice by itself; what is told here is
// what the source brought before and its file no longer has: an import never takes a session
// back, so one edited or deleted there stays here as it came.
import { originDevice } from "../history/plan";
import type { DailyAggregate } from "../history/records";
import type { HistoryView } from "../history/store";
import { DEFAULT_BUILDER_OPTIONS, type Session } from "../sessions/sessions";
import { HOUR } from "../shared/time";
import { grouped } from "./grouped";
import type { DatedPlan } from "./plan";
import type { SourceReading } from "./reading";
import { inOrder, startedBy } from "./stretches";
import { ROUNDING } from "./times";

type Planned = DatedPlan["sessions"][number];

const LONGEST_KEPT = DEFAULT_BUILDER_OPTIONS.maxSessionMs;

/**
 * Play a source brought before and its file no longer has: a session, or what is missing of a day
 * the history keeps as one total.
 * @since 0.3.0
 */
export interface GonePlay {
  /** The game's app id. */
  readonly appId: number;
  /** Its name here, when known. */
  readonly name?: string;
  /** The session's id in the history; none for a day's total. */
  readonly id?: string;
  /** When it started, or the day's first start, in ms since the epoch. */
  readonly start: number;
  /** When it ended, or the day's last end, in ms since the epoch. */
  readonly end: number;
  /** How many sessions it is: one, but for a day's total. */
  readonly sessions: number;
  /** Their time, in ms. */
  readonly activeMs: number;
}

/** What an imported session is known by in a later file: its id in the source or, where the
 *  source gave none, its game and start. The time of one with no id may change by the
 *  rounding when another follows it. */
export const nameOf = (s: Planned) => (s.id === undefined ? `${s.appId}/${s.start}` : `id:${s.id}`);

/** The same from what the history calls the session, after its device. */
function nameIn(id: string): string {
  const name = id.slice(id.indexOf("/") + 1);
  return name.startsWith("id:") ? name : name.split("/").slice(1, 3).join("/");
}

/** What a source brought before of the play one account may have. */
export interface Brought {
  readonly sessions: readonly Session[];
  readonly daily: readonly DailyAggregate[];
  /** The names of the sessions still whole: see {@link nameOf}. */
  readonly names: ReadonlySet<string>;
  /** The games it is of. */
  readonly games: ReadonlySet<number>;
  /** The game a session still whole is under, by its id in the source. */
  gameOf(s: { readonly id?: string }): number | undefined;
  /** Its first start and its last end. */
  readonly from: number;
  readonly until: number;
}

const mayShare = (a: string | undefined, b: string | undefined) => !a || !b || a === b;

const periodOf = (records: readonly (Session | DailyAggregate)[]) => ({
  from: records.reduce((first, r) => Math.min(first, r.start), Number.POSITIVE_INFINITY),
  until: records.reduce((last, r) => Math.max(last, r.end), 0),
});

/** What the reading's source brought before under the reading's account, or under any where the
 *  file or what is here does not say whose it is. */
export function broughtBefore(reading: SourceReading, view: HistoryView): Brought {
  const isItsOwn = (r: Session | DailyAggregate) =>
    r.origin === reading.origin && mayShare(r.account, reading.account);
  const sessions = view.sessions.filter(isItsOwn);
  const daily = view.daily.filter(isItsOwn);
  const byName = new Map(sessions.map((s) => [nameIn(s.id), s.appId]));
  return {
    sessions,
    daily,
    names: new Set(byName.keys()),
    games: new Set([...sessions, ...daily].map((r) => r.appId)),
    gameOf: ({ id }) => byName.get(`id:${id}`),
    ...periodOf([...sessions, ...daily]),
  };
}

const whose = ({ appId, name }: Session | DailyAggregate) => ({ appId, ...(name && { name }) });

/** A session here as play of its source. */
export const playOf = (s: Session): GonePlay => ({
  ...whose(s),
  id: s.id,
  start: s.start,
  end: s.end,
  sessions: 1,
  activeMs: s.activeMs,
});

/** How many sessions a day kept as one total has beyond the ones given: at least one where only
 *  their time falls short. The time the user set for one of them says nothing of the others. */
function lackingOf(day: DailyAggregate, inside: number, lostMs: number): number {
  const isShort = !day.corrected && lostMs > ROUNDING * day.sessions;
  return Math.max(isShort ? 1 : 0, day.sessions - inside);
}

/** What is missing of a day kept as one total: the file has fewer sessions within its hours than
 *  the day was made of, or less time. */
function missingOf(day: DailyAggregate, there: readonly Planned[]): GonePlay[] {
  const { start, end } = day;
  const inside = there
    .slice(startedBy(there, start), startedBy(there, end))
    .filter((s) => s.end <= end);
  const lostMs = inside.reduce(
    (left, s) => left - Math.min(s.activeMs, LONGEST_KEPT),
    day.activeMs,
  );
  const sessions = lackingOf(day, inside.length, lostMs);
  return sessions > 0
    ? [{ ...whose(day), start, end, sessions, activeMs: Math.max(0, lostMs) }]
    : [];
}

/** The sessions of the plan the history may hold in a day's total, by game and device, in order. */
function foldable(plan: DatedPlan, { daily, names }: Brought) {
  if (daily.length === 0) return () => [];
  const lineOf = (appId: number, device: string) => `${appId}/${device}`;
  const named = new Set(plan.sessions.map((s) => s.device));
  const devices = new Map([...named].map((name) => [name, originDevice(plan.origin, name)]));
  const lines = grouped(inOrder(plan.sessions.filter((s) => !names.has(nameOf(s)))), (s) =>
    lineOf(s.appId, devices.get(s.device) ?? ""),
  );
  return (day: DailyAggregate) => lines.get(lineOf(day.appId, day.device)) ?? [];
}

/** Tells whether the file would say what it has of a game: with games still to link, it says so
 *  only of the ones linked. */
function told({ games, sessions }: SourceReading): (r: { readonly appId: number }) => boolean {
  const played = new Set(sessions.map((s) => s.game));
  const linked = new Set(games.filter((game) => played.has(game.key)).map((game) => game.appId));
  return ({ appId }) => !linked.has(null) || linked.has(appId);
}

/** A file read with no time zone lacks play it does have. */
const isPartly = ({ leftOut }: SourceReading) => leftOut.some((out) => out.reason === "unplaced");

/** The most two clocks are apart. */
export const CLOCKS_APART = 26 * HOUR;

/** How far from its true time play here may be, or the file's own: as far as two clocks are where
 *  either was read by one. */
export const slackOf = ({ timeZone }: SourceReading, r: Session | DailyAggregate) =>
  timeZone || ("flags" in r && r.flags.startUncertain) ? CLOCKS_APART : 0;

/** What the source brought before that its file, made at `madeAt`, may lack, in order of start:
 *  a file holds all the play its program had by then. */
export function goneThere(
  reading: SourceReading,
  plan: DatedPlan,
  before: Brought,
  madeAt: number,
): GonePlay[] {
  if (isPartly(reading)) return [];
  const there = new Set(plan.sessions.map(nameOf));
  const isMissing = (r: Session | DailyAggregate) => r.end <= madeAt + slackOf(reading, r);
  const linesOf = foldable(plan, before);
  const sessions = before.sessions
    .filter((s) => isMissing(s) && !there.has(nameIn(s.id)))
    .map(playOf);
  const days = before.daily.filter(isMissing).flatMap((day) => missingOf(day, linesOf(day)));
  return inOrder([...sessions, ...days]);
}

/** The gone play the user is told of: of the games the file tells of, surely before it was made.
 *  Where the file does not say whose it is and the play here is of several accounts, what it lacks
 *  may be another's, and none is told. */
export function goneToTell(
  reading: SourceReading,
  gone: readonly GonePlay[],
  { sessions, daily }: Brought,
  madeAt: number,
): GonePlay[] {
  const accounts = new Set([...sessions, ...daily].flatMap((r) => r.account ?? []));
  if (!reading.account && accounts.size > 1) return [];
  const isTold = told(reading);
  return gone.filter((g) => isTold(g) && g.end <= madeAt);
}
