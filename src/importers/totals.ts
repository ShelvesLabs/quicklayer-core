// What becomes of a file's totals with no date. Each is kept apart from every session, the newest
// of its source, account and game: a later file's total takes the place of an earlier one. Two
// sources may hold the same change to a game's total, and a source may keep one past for every
// account of a device, so the second one's is in doubt. So is one whose game may have been linked
// to another one here when its source gave it.
import type { EarlierTime } from "../history/earlier";
import { MAX_TOTAL_MS } from "../history/plan";
import { SECOND } from "../shared/time";
import type { DatedPlan } from "./plan";

/**
 * What confirming does with a total: the source gave none for the game before (`new`), this one
 * takes the place of the one it gave (`newer`), or the one held is as new and stays (`kept`). The
 * first total a source gives for a game that has one from another source, or from the same one
 * under another account, is in doubt and stays out, unless the user brings it (`doubtful`): the
 * two may be the same time. So is the total of a game the user links, where the source gave one
 * for a game its file no longer has a total of.
 * @since 0.3.0
 */
export type TotalOutcome = "new" | "newer" | "kept" | "doubtful";

/**
 * A game's total with no date, and what confirming would do with it.
 * @since 0.3.0
 */
export interface TotalCheck {
  /** The game's app id. */
  readonly appId: number;
  /** The file's name for it, when it has one. */
  readonly name?: string;
  /** The file's total, in ms; negative where the source took more back than it gave. */
  readonly activeMs: number;
  /** The total this source gave before, in ms; null when it gave none. */
  readonly held: number | null;
  /** What confirming does with it. */
  readonly outcome: TotalOutcome;
  /** For one in doubt, whose total the history has: another source's, or this one's under
   *  another account or for another game. */
  readonly doubt?: "other-source" | "other-account" | "other-game";
  /** The game's earlier time now, of every source for this account, in ms: never below zero. */
  readonly lineBefore: number;
  /** The same after confirming. */
  readonly lineAfter: number;
}

type Total = DatedPlan["totals"][number];

const isOf = (total: Total, origin: string) => (held: EarlierTime) =>
  held.origin === origin && held.appId === total.appId && held.account === total.account;

const newest = (totals: readonly EarlierTime[]) =>
  totals.reduce<EarlierTime | null>((last, t) => (last && last.at >= t.at ? last : t), null);

/** The newest total of each source for one game and account. */
function lineOf(total: Total, earlier: readonly EarlierTime[]): EarlierTime[] {
  const origins = new Set(earlier.map((t) => t.origin));
  return [...origins].flatMap((origin) => newest(earlier.filter(isOf(total, origin))) ?? []);
}

const sum = (totals: readonly { readonly activeMs: number }[]) =>
  totals.reduce((ms, t) => ms + t.activeMs, 0);

type Doubt = NonNullable<TotalCheck["doubt"]>;

/** Whether two totals come from the same file, which gives another sum when its games are linked
 *  otherwise. */
const isOneFile = (at: number, heldAt: number) => heldAt >= at && heldAt - at < SECOND;

function outcomeOf(
  total: Total,
  held: EarlierTime | null,
  at: number,
  dated: boolean,
): TotalOutcome {
  if (!held) return "new";
  const changes = held.activeMs !== total.activeMs;
  const takesItsPlace = at > held.at ? dated || changes : changes && isOneFile(at, held.at);
  return takesItsPlace ? "newer" : "kept";
}

/** The line's sum once the file's total is in the place of the one its source gave before. */
const afterIt = (before: number, total: Total, held: EarlierTime | null) =>
  before - (held?.activeMs ?? 0) + total.activeMs;

export const stays = (outcome: TotalOutcome) => outcome === "kept" || outcome === "doubtful";

/** When and from which plan the totals come, and which games' the user brings in any case. */
interface Bringing {
  readonly origin: string;
  readonly at: number;
  readonly dated: boolean;
  readonly brought: readonly number[];
  readonly links: Links;
}

/** How the file's games are linked here. */
export interface Links {
  /** The games the user links, which the same play may not have gone to before. */
  readonly movable: ReadonlySet<number>;
  /** Every total of the file, those the user leaves out too. */
  readonly totals: DatedPlan["totals"];
}

/** Whether the source gave a total for another game that the file does not give again: this one
 *  may be it, its game linked otherwise then. */
function isMoved(total: Total, earlier: readonly EarlierTime[], bringing: Bringing): boolean {
  const { origin, at, links } = bringing;
  const isGivenAgain = (t: EarlierTime) =>
    links.totals.some(
      (now) =>
        now.appId === t.appId && (at >= t.at || isOneFile(at, t.at) || now.activeMs === t.activeMs),
    );
  const isLost = (t: EarlierTime) =>
    t.origin === origin && t.appId !== total.appId && t.activeMs !== 0 && !isGivenAgain(t);
  return links.movable.has(total.appId) && earlier.some(isLost);
}

/** Why the first total a source gives for a game and account may be time the history has. */
function firstDoubt(
  total: Total,
  line: readonly EarlierTime[],
  earlier: readonly EarlierTime[],
  origin: string,
): Doubt | null {
  const isOfTheSource = (t: EarlierTime) => t.origin === origin;
  if (line.length > 0) return "other-source";
  const isTheGame = (t: EarlierTime) => t.appId === total.appId;
  return earlier.filter(isTheGame).some(isOfTheSource) ? "other-account" : null;
}

/** Why the total may be time the history has. Once one is in, a later file's takes its place with
 *  nothing to ask, but where it grew by what another game may have lost. */
function doubtOf(
  total: Total,
  line: readonly EarlierTime[],
  earlier: readonly EarlierTime[],
  bringing: Bringing,
): Doubt | null {
  const held = line.find((t) => t.origin === bringing.origin);
  if (bringing.brought.includes(total.appId) || held?.activeMs === total.activeMs) return null;
  if (isMoved(total, earlier, bringing)) return "other-game";
  return held ? null : firstDoubt(total, line, earlier, bringing.origin);
}

const lineWith = (outcome: TotalOutcome, doubt: Doubt | null, before: number, after: number) => ({
  outcome,
  ...(doubt && { doubt }),
  lineBefore: Math.max(0, before),
  lineAfter: Math.max(0, stays(outcome) ? before : after),
});

function checkOf(total: Total, earlier: readonly EarlierTime[], bringing: Bringing): TotalCheck {
  const line = lineOf(total, earlier);
  const held = line.find((t) => t.origin === bringing.origin) ?? null;
  const doubt = doubtOf(total, line, earlier, bringing);
  const outcome = doubt ? "doubtful" : outcomeOf(total, held, bringing.at, bringing.dated);
  const before = sum(line);
  return {
    appId: total.appId,
    ...(total.name && { name: total.name }),
    activeMs: total.activeMs,
    held: held?.activeMs ?? null,
    ...lineWith(outcome, doubt, before, afterIt(before, total, held)),
  };
}

/**
 * What a plan's totals would do to the earlier time the history holds. A plan that does not say
 * when its file was made counts as made now, and a total the history does not take has no check.
 * `brought` has the games, by app id, whose total in doubt the user brings, and `links` how the
 * file's games are linked here.
 * @since 0.3.0
 */
export function totalChecks(
  plan: DatedPlan,
  earlier: readonly EarlierTime[],
  now: number,
  brought: readonly number[] = [],
  links: Links = { movable: new Set(), totals: plan.totals },
): TotalCheck[] {
  const at = Math.min(plan.takenAt ?? now, now);
  const bringing = { origin: plan.origin, at, dated: plan.takenAt !== undefined, brought, links };
  return plan.totals
    .filter((total) => Math.abs(total.activeMs) <= MAX_TOTAL_MS)
    .map((total) => checkOf(total, earlier, bringing));
}

/** Whether confirming would change the game's earlier time. */
export const changesLine = (total: TotalCheck) =>
  !stays(total.outcome) && total.activeMs !== (total.held ?? 0);

/** The date a plan's totals are given at. One that changed since the same file was brought goes in
 *  only as newer than it was, so it is dated right after. */
export function givenAt(
  { origin, takenAt, totals }: DatedPlan,
  earlier: readonly EarlierTime[],
): Pick<DatedPlan, "takenAt"> {
  if (takenAt === undefined) return {};
  const isChanged = (t: EarlierTime) =>
    totals.some((now) => now.appId === t.appId && now.activeMs !== t.activeMs);
  const same = earlier.filter(
    (t) => t.origin === origin && isOneFile(takenAt, t.at) && isChanged(t),
  );
  return { takenAt: same.reduce((at, t) => Math.max(at, t.at + 1), takenAt) };
}
