// A reading as the plan the history checks, matches and stores.
import type {
  ImportPlan,
  LeftOut,
  PlannedGame,
  PlannedSession,
  PlannedTotal,
} from "../history/plan";
import { grouped } from "./grouped";
import type { SourceReading, StayedOut } from "./reading";

type Owned<T extends PlannedGame> = T & { readonly appId: number };

/**
 * An import's plan: every item has its game, and the plan says when its source's data was taken.
 * Of two totals of one source, account and game, the later is the one to keep.
 * @since 0.3.0
 */
export interface DatedPlan extends ImportPlan {
  readonly sessions: readonly Owned<PlannedSession>[];
  readonly totals: readonly Owned<PlannedTotal>[];
  /** When the file was made, in ms since the epoch, when it says. */
  readonly takenAt?: number;
}

/** Whose play the items of a game are; null while nobody said which game it is. */
function owners(reading: SourceReading): (key: string) => Owned<PlannedGame> | null {
  const games = new Map(reading.games.map((game) => [game.key, game]));
  const { account } = reading;
  return (key) => {
    const game = games.get(key);
    if (!game || game.appId === null) return null;
    return {
      appId: game.appId,
      ...(game.name && { name: game.name }),
      ...(account && { account }),
    };
  };
}

const OF_THE_HISTORY: ReadonlySet<string> = new Set([
  "malformed",
  "unfinished",
  "future",
  "too-old",
]);

/** The history counts only its own reasons; the others are the import's to tell. */
export const isOfTheHistory = (out: StayedOut): out is LeftOut => OF_THE_HISTORY.has(out.reason);

/** One total for each game of this device: two games of the file linked to one are summed. */
function totalsByApp(totals: readonly Owned<PlannedTotal>[]): Owned<PlannedTotal>[] {
  return [...grouped(totals, (total) => total.appId).values()].map((same) => ({
    ...same[0],
    activeMs: same.reduce((sum, total) => sum + total.activeMs, 0),
  }));
}

/**
 * The plan of a reading: the play of the games this device knows. A game still to link brings
 * nothing, and neither does a total the user left out.
 * @since 0.3.0
 */
export function planOf(reading: SourceReading, withoutTotals: readonly number[] = []): DatedPlan {
  const owner = owners(reading);
  const owned = <T extends { readonly game: string }>(items: readonly T[]) =>
    items.flatMap(({ game, ...item }) => {
      const whose = owner(game);
      return whose ? [{ ...item, ...whose }] : [];
    });
  return {
    origin: reading.origin,
    ...(reading.takenAt !== undefined && { takenAt: reading.takenAt }),
    sessions: owned(reading.sessions),
    days: [],
    totals: totalsByApp(owned(reading.totals)).filter((t) => !withoutTotals.includes(t.appId)),
    leftOut: reading.leftOut.filter(isOfTheHistory),
  };
}
