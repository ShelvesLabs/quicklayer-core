// Play that may be here already under another guise: a file's new session beside the one here it
// may be. Nothing in a file ties the two, so the new one is in doubt and the user, who sees both,
// says whether it goes in.
import type { DailyAggregate } from "../history/records";
import type { HistoryView } from "../history/store";
import type { Session } from "../sessions/sessions";
import { grouped } from "./grouped";
import { type Compared, likenesses } from "./likeness";
import type { DatedPlan } from "./plan";
import { type GonePlay, nameOf, playOf } from "./repeats";
import { apartBy, crosser, inOrder, type Stretch } from "./stretches";

type Planned = DatedPlan["sessions"][number];

/**
 * A session of a file that may be one here already.
 * @since 0.3.0
 */
export interface ChangedPlay {
  /** What the user's choice names it by: see `ImportChoices.withEdited`. */
  readonly key: string;
  /** When it started, in ms since the epoch. */
  readonly start: number;
  /** When it ended, in ms since the epoch. */
  readonly end: number;
  /** Its time, in ms. */
  readonly activeMs: number;
  /** What becomes of it: it stays out (`doubtful`), the user brings it beside the one here
   *  (`added`), or it stays out whatever the user says, since it crosses the one here
   *  (`crossing`). */
  readonly outcome: "doubtful" | "added" | "crossing";
}

/**
 * Play brought before beside the sessions of a file that may be it: the source's user edited it
 * since, it was read by another clock, or its game was linked to another one here.
 * @since 0.3.0
 */
export interface EditedPlay {
  /** The play here, as it came. */
  readonly here: GonePlay;
  /** What the file has instead, in order of start. */
  readonly there: readonly ChangedPlay[];
}

/** What the history does by itself with the sessions looked at. */
export interface Scope {
  readonly now: number;
  /** The start of what the history keeps. */
  readonly oldest: number;
}

/** Imported play here that is a session to the millisecond, but under another game: a game of a
 *  source may be linked now to one and now to another. */
function twins({ sessions }: HistoryView): (s: Planned) => GonePlay | null {
  const keyOf = (s: Pick<Session, "start" | "activeMs">) => `${s.start}/${s.activeMs}`;
  const held = new Map(sessions.filter((s) => s.origin).map((s) => [keyOf(s), s]));
  return (s) => {
    const twin = held.get(keyOf(s));
    return twin && twin.appId !== s.appId ? playOf(twin) : null;
  };
}

/** Tells whether a session crosses play of its game and account the history has. */
function crossesHeld({ sessions, open, daily }: HistoryView): (s: Planned) => boolean {
  const byGame = grouped<number, Session | DailyAggregate>(
    [...sessions, ...open, ...daily],
    (r) => r.appId,
  );
  const lines = new Map<string, (s: Stretch) => boolean>();
  return (s) => {
    const key = `${s.appId}/${s.account}`;
    const isSame = (r: Session | DailyAggregate) =>
      !r.account || !s.account || r.account === s.account;
    const line = lines.get(key) ?? crosser((byGame.get(s.appId) ?? []).filter(isSame));
    lines.set(key, line);
    return line(s);
  };
}

/** What a plan's sessions make of play brought before. */
export interface Edited {
  readonly pairs: readonly EditedPlay[];
  /** The sessions that stay out until the user brings them. */
  readonly doubtful: readonly Planned[];
}

/** A session beside the gone play it may be. */
interface Found {
  readonly s: Planned;
  readonly here: GonePlay;
  readonly outcome: ChangedPlay["outcome"];
}

const changed = ({ s, outcome }: Found): ChangedPlay => ({
  key: nameOf(s),
  start: s.start,
  end: s.end,
  activeMs: s.activeMs,
  outcome,
});

const pairsOf = (found: readonly Found[]): EditedPlay[] =>
  [...grouped(found, (each) => each.here)]
    .map(([here, same]) => ({ here, there: inOrder(same.map(changed)) }))
    .sort((a, b) => a.here.start - b.here.start);

/** A session that crosses play here is the history's to judge: told only beside the one it is. */
const crossed = (here: GonePlay, s: Planned) =>
  here.id !== undefined && apartBy(here, s) === 0 ? "crossing" : null;

/** Finds the sessions that may be play its source brought before. `picked` has the keys of the
 *  ones the user brings. */
export function editedThere(
  sessions: readonly Planned[],
  compared: Compared,
  view: HistoryView,
  { now, oldest }: Scope,
  picked: readonly string[] = [],
): Edited {
  const { names } = compared.before;
  const news = sessions.filter((s) => !names.has(nameOf(s)) && s.end >= oldest && s.end <= now);
  const [twinOf, like] = [twins(view), likenesses(news, compared)];
  const crosses = crossesHeld(view);
  const brings = new Set(picked);
  const chosen = (s: Planned) => (brings.has(nameOf(s)) ? "added" : "doubtful");
  const outcomeOf = (s: Planned, here: GonePlay) => (crosses(s) ? crossed(here, s) : chosen(s));
  const found = news.flatMap((s): Found[] => {
    const here = twinOf(s) ?? like.get(s);
    const outcome = here && outcomeOf(s, here);
    return outcome ? [{ s, here, outcome }] : [];
  });
  return {
    pairs: pairsOf(found),
    doubtful: found.filter((each) => each.outcome === "doubtful").map((each) => each.s),
  };
}
