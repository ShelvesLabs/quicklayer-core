// The games a history knows, for a dialog that asks which one a session is of.
import type { ShownHistory } from "./stats-reader";

/** A game with play in the history. */
export interface KnownGame {
  readonly appId: number;
  /** The name its play has, when any has one. */
  readonly name?: string;
  /** When its last play started, in ms since the epoch. */
  readonly last: number;
}

type Play = Pick<KnownGame, "appId" | "name"> & { readonly start: number };

function seen(known: Map<number, KnownGame>, { appId, name, start }: Play) {
  const before = known.get(appId);
  const called = before?.name ?? name;
  known.set(appId, {
    appId,
    ...(called !== undefined && { name: called }),
    last: Math.max(before?.last ?? 0, start),
  });
  return known;
}

/** Every game the history has play of, the one played last first. */
export function knownGames(history: ShownHistory): KnownGame[] {
  const plays: readonly Play[] = [...history.sessions, ...history.open, ...history.daily];
  const known = plays.reduce(seen, new Map<number, KnownGame>());
  return [...known.values()].sort((a, b) => b.last - a.last);
}
