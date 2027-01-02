// The two ways to narrow what a screen shows: a scope changes what a report counts, a list only
// which of its games are shown.
import { deviceOf, type PlayHistory } from "./plays";

/**
 * Whose play a report counts. What is left out counts every one.
 * @since 0.3.0
 */
export interface PlayScope {
  /** One account's play; null for play with no known account. */
  readonly account?: string | null;
  /** One device's play. */
  readonly device?: string;
  /** Only these games: a collection, a genre or a platform, as the caller resolved it. */
  readonly games?: ReadonlySet<number>;
}

interface Owned {
  readonly appId: number;
  readonly account?: string;
}

/** Whether a play belongs to a scope. */
export function inScope(scope: PlayScope): (play: Owned & { device?: string }) => boolean {
  const { account, device, games } = scope;
  return (play) =>
    (account === undefined || (play.account ?? null) === account) &&
    (device === undefined || play.device === device) &&
    (games?.has(play.appId) ?? true);
}

/**
 * A history with only a scope's play, for {@link dayPlay} and {@link earlierTime}; a report takes
 * the scope itself. A total with no date has no device, so a device's scope leaves it out.
 * @since 0.3.0
 * @example
 * dayPlay(scopedHistory(view, { games: new Set([440]) }), engine.today(), calendar);
 */
export function scopedHistory(history: PlayHistory, scope: PlayScope): PlayHistory {
  const holds = inScope(scope);
  const played = (s: Owned & { device?: string }) =>
    holds({ appId: s.appId, account: s.account, device: deviceOf(s.device, history) });
  return {
    device: history.device,
    otherEditions: history.otherEditions,
    sessions: history.sessions.filter(played),
    open: history.open.filter(played),
    daily: history.daily.filter(played),
    earlier: history.earlier?.filter(holds),
  };
}

/**
 * What orders a list of games: the time played, the last play, the sessions or the name.
 * @since 0.3.0
 */
export type ListOrder = "time" | "recent" | "sessions" | "name";

/**
 * Which of a report's games a list shows, and in what order.
 * @since 0.3.0
 */
export interface GameList {
  /** Text the name holds, whatever its case and accents. */
  readonly name?: string;
  /** The least time played in the period, in ms. */
  readonly minMs?: number;
  /** Defaults to `time`. */
  readonly order?: ListOrder;
}

/** The part of a game's line a list reads. */
interface Listed {
  readonly name?: string;
  readonly activeMs: number;
  readonly sessions: number;
  readonly lastPlayed: number;
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** By name, those without one last. */
function byName(a: Listed, b: Listed): number {
  if (a.name === undefined || b.name === undefined)
    return Number(a.name === undefined) - Number(b.name === undefined);
  return plain(a.name).localeCompare(plain(b.name));
}

const ORDERS: Readonly<Record<ListOrder, (a: Listed, b: Listed) => number>> = {
  time: (a, b) => b.activeMs - a.activeMs,
  recent: (a, b) => b.lastPlayed - a.lastPlayed,
  sessions: (a, b) => b.sessions - a.sessions,
  name: byName,
};

/**
 * The games a list shows. The report keeps its totals and each game its share, whatever is listed.
 * @since 0.3.0
 * @example
 * listGames(report.games, { name: "valley", minMs: 30 * MINUTE, order: "recent" });
 */
export function listGames<G extends Listed>(games: readonly G[], list: GameList): G[] {
  const text = plain(list.name?.trim() ?? "");
  return games
    .filter((g) => g.activeMs >= (list.minMs ?? 0) && plain(g.name ?? "").includes(text))
    .sort(ORDERS[list.order ?? "time"]);
}
