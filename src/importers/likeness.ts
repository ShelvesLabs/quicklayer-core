// Which play the source brought before a new session of its file may be, once the file no longer
// has that play: the same session changed there, read by another clock, or of a game now linked
// to another one here.
import { longestTimeOf } from "../sessions/sessions";
import { SECOND } from "../shared/time";
import { grouped } from "./grouped";
import type { DatedPlan } from "./plan";
import type { SourceSession } from "./reading";
import { type Brought, CLOCKS_APART, type GonePlay } from "./repeats";
import { apartBy, inOrder, type Stretch, startedBy } from "./stretches";

type Planned = DatedPlan["sessions"][number];

/** The same play read in two time zones is no further from itself than two clocks are, and an edit
 *  seldom moves a session more. */
const NEAR = CLOCKS_APART;

type Timed = Pick<GonePlay, "activeMs" | "start" | "end">;

/** The time the history keeps of a session: no more than it lasted. */
const kept = (s: Timed) => Math.min(s.activeMs, longestTimeOf(s));

/** Whether two sessions took the same time, to the second, as the history keeps it. */
const tookTheSame = (a: Timed, b: Timed) => Math.abs(kept(a) - kept(b)) < SECOND;

/** The gone play nearest to a session, of the two it starts between. */
function nearestOf(gone: readonly GonePlay[], s: Stretch): GonePlay {
  const at = startedBy(gone, s.start);
  return gone
    .slice(Math.max(0, at - 1), at + 1)
    .reduce((near, g) => (apartBy(g, s) < apartBy(near, s) ? g : near));
}

/** Whether gone play of one game looks like a session of another: near it, with its start or its
 *  time. A day's total of several sessions tells no more than its hours. */
function looksLike(gone: readonly GonePlay[], s: SourceSession | Planned): boolean {
  const [from, to] = [startedBy(gone, s.start - NEAR), startedBy(gone, s.end + NEAR)];
  return gone
    .slice(from, to)
    .some((g) => g.sessions > 1 || g.start === s.start || tookTheSame(g, s));
}

/** Tells whether the play a game's sessions are may be here under another game: one of them is, or
 *  looks like its play; or the file has nothing of that one any more and this one is new here. */
function wasUnder(sessions: readonly Planned[], compared: Compared) {
  const { movable, moved, before, played, unlinked } = compared;
  const { appId } = sessions[0];
  if (!movable.has(appId)) return () => false;
  const known = new Set(moved.filter((s) => s.appId === appId).map((s) => s.before));
  const isNew = !before.games.has(appId);
  const isLeft = (game: number, gone: readonly GonePlay[]) =>
    played.has(game) || unlinked.some((s) => before.gameOf(s) === game || looksLike(gone, s));
  return (game: number, gone: readonly GonePlay[]) =>
    known.has(game) || (isNew && !isLeft(game, gone)) || sessions.some((s) => looksLike(gone, s));
}

/** The gone play of a game: its own and, for one the user links, that of any other game its
 *  sessions were under before. */
function goneOf(
  sessions: readonly Planned[],
  byGame: ReadonlyMap<number, readonly GonePlay[]>,
  compared: Compared,
): GonePlay[] {
  const { appId } = sessions[0];
  const isIts = wasUnder(sessions, compared);
  const others = [...byGame].filter(([game, gone]) => game !== appId && isIts(game, gone));
  return inOrder([...(byGame.get(appId) ?? []), ...others.flatMap(([, gone]) => gone)]);
}

type Like = readonly [s: Planned, here: GonePlay];

/** An edit comes back as one session or, over midnight, as two. More than that of a game is play
 *  that was never brought, not what became of the play it lost. */
const fewOf = (like: readonly Like[], lost: number) => (like.length <= 2 * lost ? like : []);

/** The sessions of one game that may be play it lost, each with the play: one near it, or amid
 *  the play brought before; and, where they are few, one from before all of it, or one as long
 *  as the play lost, wherever it is. */
function likeIn(
  sessions: readonly Planned[],
  gone: readonly GonePlay[],
  { from, until }: Brought,
): Like[] {
  if (gone.length === 0) return [];
  const all = sessions.map((s): Like => [s, nearestOf(gone, s)]);
  const isClose = ([s, near]: Like) =>
    apartBy(near, s) <= NEAR || (s.start >= from && s.start < until);
  const far = all.filter((like) => !isClose(like));
  const lost = gone.reduce((sum, g) => sum + g.sessions, 0);
  const asLong = far.flatMap(([s]): Like[] => {
    const same = gone.find((g) => tookTheSame(g, s));
    return same ? [[s, same]] : [];
  });
  const early = far.filter(([s]) => s.start < from);
  return [...all.filter(isClose), ...fewOf(early, lost), ...fewOf(asLong, lost)];
}

/** What a file's sessions are compared with. */
export interface Compared {
  /** What the source brought before and the file no longer has. */
  readonly gone: readonly GonePlay[];
  readonly before: Brought;
  /** The games of this device a link of the user's leads to: another time, the same play of the
   *  file may have gone to another one. */
  readonly movable: ReadonlySet<number>;
  /** The games of this device the file has play of. */
  readonly played: ReadonlySet<number | null>;
  /** Its sessions of games still to link. */
  readonly unlinked: readonly SourceSession[];
  /** Games of the file with a session here, by its id, under another game: that one. */
  readonly moved: readonly { readonly appId: number; readonly before: number }[];
}

/** The new sessions of a file that may be play its source brought before, each with that play. */
export function likenesses(
  sessions: readonly Planned[],
  compared: Compared,
): ReadonlyMap<Planned, GonePlay> {
  const byGame = grouped(compared.gone, (g) => g.appId);
  const games = grouped(sessions, (s) => s.appId);
  return new Map(
    [...games.values()].flatMap((game) =>
      likeIn(game, goneOf(game, byGame, compared), compared.before),
    ),
  );
}
