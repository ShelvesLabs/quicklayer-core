// What an import would do, told before anything is stored: what goes in, what is here already,
// what stays out and why.
import type { PlanRefusal } from "../history/plan";
import type { ImportCounts, ImportPreview } from "../history/preview";
import type { DailyAggregate } from "../history/records";
import type { HistoryView } from "../history/store";
import type { Session } from "../sessions/sessions";
import { type ImportChoices, chosen } from "./choices";
import type { EditedPlay } from "./edited";
import type { HeldElsewhere } from "./elsewhere";
import { grouped } from "./grouped";
import type { ImportEngine } from "./importer";
import { type ImportNote, namedNote } from "./notes";
import { type GameOutcome, gameOutcome, type ImportTimes, leftWithTime, timesOf } from "./outcomes";
import { type DatedPlan, isOfTheHistory } from "./plan";
import type { SourceReading, SourceSession, StayedOut } from "./reading";
import { type Brought, type GonePlay, slackOf } from "./repeats";
import { previewed } from "./room";
import { askedOf, type Held, type Settled, settle } from "./settled";
import { changesLine, type TotalCheck } from "./totals";
import { type Turn, turns } from "./turns";

/**
 * A game of this device that a file has sessions of.
 * @since 0.3.0
 */
export interface GameCheck {
  /** Its app id. */
  readonly appId: number;
  /** The file's name for it, when it has one. */
  readonly name?: string;
  /** Its sessions in the file. */
  readonly sessions: number;
  /** The time the file has for them, in ms; only `time.added` of it goes in. */
  readonly fileMs: number;
  /** How many of them go in, are here already or are in doubt, counting what the history holds
   *  from another source or under another account and what may be an edit. */
  readonly counts: ImportCounts;
  /** Their time by what becomes of it. */
  readonly time: ImportTimes;
}

/**
 * A game of a file that nobody linked to one of this device: nothing of it goes in.
 * @since 0.3.0
 */
export interface UnlinkedCheck {
  /** The source's own id for it. */
  readonly key: string;
  /** Its name there, when the file has one. */
  readonly name?: string;
  /** Its number there, to show for a game with no name. */
  readonly number?: number;
  /** This device's shortcuts it may be, the likeliest first: the one of its number, then those
   *  of its name. None is linked without the user. */
  readonly suggestions: readonly number[];
  /** Its sessions in the file. */
  readonly sessions: number;
  /** Their time, in ms. */
  readonly activeMs: number;
  /** Its total with no date, in ms, when the file has one. */
  readonly totalMs?: number;
}

/**
 * Why confirming would add nothing: the file holds no play, all it holds is here already, or
 * what is not here stays out.
 * @since 0.3.0
 */
export type NothingToAdd = "empty" | "all-here" | "all-out";

/**
 * What confirming an import would do. Nothing was stored to tell it.
 * @since 0.3.0
 */
export interface ImportCheck {
  /** What confirming hands to the history: the file's play of the games this device knows, less
   *  what is held from elsewhere, what may be an edit and the totals in doubt. */
  readonly plan: DatedPlan;
  /** The history's own count of what the plan adds, has already and leaves in doubt, with the
   *  period, the accounts and the games. */
  readonly whole: ImportPreview;
  /** What the history holds of the file from another source or under another account. */
  readonly elsewhere: HeldElsewhere;
  /** Sessions the source may have changed since it brought them: what is here beside what the file
   *  has now. The file's are in doubt until the user brings them. */
  readonly edited: readonly EditedPlay[];
  /** How many of the file's sessions go in, are here already and are in doubt: the history's
   *  count, what is held from elsewhere and what may have been edited, together. */
  readonly sessions: ImportCounts;
  /** The time of those sessions by what becomes of it: the games' times, summed. */
  readonly time: ImportTimes;
  /** The same count and time for each game, in the file's order. */
  readonly games: readonly GameCheck[];
  /** The games still to link. */
  readonly toLink: readonly UnlinkedCheck[];
  /** The totals with no date, in the file's order, and what becomes of each. */
  readonly totals: readonly TotalCheck[];
  /** Everything that stays out, by reason: sessions, and the time cut from sessions that go in. */
  readonly stayedOut: readonly StayedOut[];
  /** What else the user is told before confirming. */
  readonly notes: readonly ImportNote[];
  /** Whether the edition keeps restore points, without which an import is not undone: tell it
   *  before the user confirms. */
  readonly canUndo: boolean;
  /** Whether confirming would add anything. */
  readonly adds: boolean;
  /** Why it would not; null when it would. */
  readonly whyNot: NothingToAdd | null;
  /** The time zone local times were read in, when the file has any: storing keeps it first. */
  readonly timeZone?: string;
}

/**
 * Why there is nothing to confirm: the history is not open yet, or it does not take the plan.
 * @since 0.3.0
 */
export type CheckRefusal = PlanRefusal | "not-ready";

interface Tally {
  readonly sessions: number;
  readonly activeMs: number;
}

const tallyOf = (sessions: readonly { readonly activeMs: number }[]): Tally => ({
  sessions: sessions.length,
  activeMs: sessions.reduce((sum, s) => sum + s.activeMs, 0),
});

/** The games of a file nobody linked, each with what it brings. */
export function gamesToLink(reading: SourceReading): UnlinkedCheck[] {
  const sessions = grouped<string, SourceSession>(reading.sessions, (s) => s.game);
  const totals = new Map(reading.totals.map((total) => [total.game, total.activeMs]));
  const brings = (key: string) => sessions.has(key) || totals.has(key);
  return reading.games
    .filter((game) => game.appId === null && brings(game.key))
    .map(({ key, name, number, suggestions = [] }) => ({
      key,
      ...(name && { name }),
      ...(number !== undefined && { number }),
      suggestions,
      ...tallyOf(sessions.get(key) ?? []),
      ...(totals.has(key) && { totalMs: totals.get(key) }),
    }));
}

const byApp = <T extends { readonly appId: number }>(items: readonly T[]) =>
  grouped(items, (item) => item.appId);

/** The history's records by game: a game's sessions are matched against that game's alone. */
function heldByGame(view: HistoryView): (appId: number) => HistoryView {
  const [sessions, open, daily] = [byApp(view.sessions), byApp(view.open), byApp(view.daily)];
  return (appId) => ({
    ...view,
    sessions: sessions.get(appId) ?? [],
    open: open.get(appId) ?? [],
    daily: daily.get(appId) ?? [],
  });
}

type Planned = DatedPlan["sessions"];

/** The sessions of a game the history is not asked about. */
type KeptBack = Pick<Settled, "same" | "doubtful" | "skipped">;

/** The history's count with what is not asked of it. */
function withKeptBack({ counts, time, ...rest }: GameOutcome, back: KeptBack): GameOutcome {
  const [same, doubtful, skipped] = [back.same, back.doubtful, back.skipped].map(tallyOf);
  return {
    ...rest,
    counts: {
      added: counts.added,
      existing: counts.existing + same.sessions,
      doubtful: counts.doubtful + doubtful.sessions,
    },
    time: {
      added: time.added,
      existing: time.existing + same.activeMs,
      doubtful: time.doubtful + doubtful.activeMs,
      out: time.out + skipped.activeMs,
    },
  };
}

/** What becomes of each game's sessions: the history's match against that game's records alone,
 *  with what is not asked of it. */
function outcomesIn(settled: Settled, engine: ImportEngine, held: Held) {
  const { origin } = settled.plan;
  const rest = byApp(settled.plan.sessions);
  const [same, doubtful, skipped] = [settled.same, settled.doubtful, settled.skipped].map(byApp);
  const here = heldByGame(held.view);
  const asked = askedOf(engine, held.now);
  const of = (pile: Map<number, Planned>, appId: number) => pile.get(appId) ?? [];
  return (appId: number): GameOutcome =>
    withKeptBack(gameOutcome(origin, of(rest, appId), here(appId), asked), {
      same: of(same, appId),
      doubtful: of(doubtful, appId),
      skipped: of(skipped, appId),
    });
}

function checkOfGame(appId: number, sessions: Planned, outcome: GameOutcome): GameCheck {
  const file = tallyOf(sessions);
  return {
    appId,
    ...(sessions[0].name && { name: sessions[0].name }),
    sessions: file.sessions,
    fileMs: file.activeMs,
    counts: outcome.counts,
    time: outcome.time,
  };
}

/** Each game's check beside the outcome it was made of, in the file's order. */
async function gameChecks(all: Planned, outcomeOf: (appId: number) => GameOutcome, turn: Turn) {
  const games: { readonly check: GameCheck; readonly outcome: GameOutcome }[] = [];
  for (const [appId, sessions] of byApp(all)) {
    const outcome = outcomeOf(appId);
    games.push({ check: checkOfGame(appId, sessions, outcome), outcome });
    await turn();
  }
  return games;
}

/** What stays out with its time told by the games' outcomes. */
type LeftWithTime = ReturnType<typeof leftWithTime>;

function stayedOutOf(
  whole: ImportPreview,
  reading: SourceReading,
  left: LeftWithTime,
  settled: Settled,
  count: { readonly doubtful: number; readonly toLink: number },
) {
  const skipped = tallyOf(settled.skipped);
  const timed = (out: StayedOut): StayedOut =>
    out.reason === "too-old" ? { ...out, activeMs: left.tooOldMs } : out;
  const all: StayedOut[] = [
    ...whole.leftOut.map(timed),
    { reason: "capped", ...left.capped },
    ...reading.leftOut.filter((out) => !isOfTheHistory(out)),
    { reason: "doubtful", count: count.doubtful },
    { reason: "before-since", count: skipped.sessions, activeMs: skipped.activeMs },
    { reason: "to-link", count: count.toLink },
  ];
  return all.filter((out) => out.count > 0);
}

const accountsHeld = (view: HistoryView) =>
  new Set([...view.sessions, ...view.daily].flatMap((r) => (r.account ? [r.account] : [])));

/** Whose play the file is, where that is not plainly the signed-in account's. */
function accountNotes(reading: SourceReading, engine: ImportEngine, held: Held): ImportNote[] {
  const count = reading.sessions.length;
  const { account } = reading;
  if (count + reading.totals.length === 0) return [];
  if (!account) return [{ code: "no-account", count }];
  const accounts = accountsHeld(held.view);
  const notes: ImportNote[] = [];
  if (account !== engine.state.get().account) notes.push({ code: "other-account", count });
  if (accounts.size > 0 && !accounts.has(account)) notes.push({ code: "account-unseen", count });
  return notes;
}

const sumOf = <T>(items: readonly T[], of: (item: T) => number) =>
  items.reduce((sum, item) => sum + of(item), 0);

/** What the source brought before that the file lacks now, told when there is any. */
function goneNotes(gone: readonly GonePlay[]): ImportNote[] {
  const names = [...new Set(gone.map((g) => g.name ?? `${g.appId}`))];
  const count = sumOf(gone, (g) => g.sessions);
  const activeMs = sumOf(gone, (g) => g.activeMs);
  return namedNote("gone-there", names).map((note) => ({ ...note, count, activeMs }));
}

/** The play the source brought that began after this file was made: it brought a newer one. */
function olderNotes(reading: SourceReading, { sessions, daily }: Brought): ImportNote[] {
  const { takenAt = Number.POSITIVE_INFINITY } = reading;
  const isLater = (r: Session | DailyAggregate) => r.start >= takenAt + slackOf(reading, r);
  const count = sessions.filter(isLater).length + sumOf(daily.filter(isLater), (d) => d.sessions);
  return count > 0 ? [{ code: "older-file", count }] : [];
}

function whyNotOf(
  adds: boolean,
  reading: SourceReading,
  stayedOut: readonly StayedOut[],
): NothingToAdd | null {
  if (adds) return null;
  if (reading.sessions.length + reading.totals.length === 0) return "empty";
  const isOut = stayedOut.length > 0 || reading.games.some((game) => game.appId === null);
  return isOut ? "all-out" : "all-here";
}

async function checkOf(
  engine: ImportEngine,
  read: SourceReading,
  held: Held,
  whole: ImportPreview,
  settled: Settled,
  turn: Turn,
): Promise<ImportCheck> {
  const { all, totals, plan, gone, before } = settled;
  const toLink = gamesToLink(read);
  const sessions = {
    added: whole.sessions.added,
    existing: whole.sessions.existing + settled.same.length,
    doubtful: whole.sessions.doubtful + settled.doubtful.length,
  };
  const games = await gameChecks(all.sessions, outcomesIn(settled, engine, held), turn);
  const stayedOut = stayedOutOf(
    whole,
    read,
    leftWithTime(games.map((game) => game.outcome)),
    settled,
    {
      doubtful: sessions.doubtful,
      toLink: toLink.reduce((sum, game) => sum + game.sessions, 0),
    },
  );
  const adds = whole.sessions.added > 0 || totals.some(changesLine);
  return {
    plan,
    whole,
    elsewhere: settled.elsewhere,
    edited: settled.edited,
    sessions,
    time: timesOf(games.map((game) => game.check.time)),
    games: games.map((game) => game.check),
    toLink,
    totals,
    stayedOut,
    notes: [
      ...accountNotes(read, engine, held),
      ...read.notes,
      ...olderNotes(read, before),
      ...goneNotes(gone),
    ],
    canUndo: (await engine.restorePoints()) !== null,
    adds,
    whyNot: whyNotOf(adds, read, stayedOut),
    ...(read.timeZone && { timeZone: read.timeZone }),
  };
}

/**
 * Fourth stage: what importing a reading would do to the engine's history, changing nothing.
 * Check again whenever the user changes a choice. A long file is checked in turns, so the page
 * goes on answering; one refused as `too-large` may fit in part: see {@link roomFor}.
 * @since 0.3.0
 */
export async function checkImport(
  engine: ImportEngine,
  reading: SourceReading,
  choices: ImportChoices = {},
): Promise<ImportCheck | CheckRefusal> {
  const turn = turns();
  const read = chosen(reading, choices);
  const held = engine.historyView();
  if (held === null) return "not-ready";
  const settled = await settle(engine, read, choices, held, turn);
  await turn();
  const whole = (await previewed(engine, settled.plan, turn)) ?? "not-ready";
  if (typeof whole === "string") return whole;
  await turn();
  return checkOf(engine, read, held, whole, settled, turn);
}
