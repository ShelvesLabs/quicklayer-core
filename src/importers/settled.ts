// What the user's choices and the history make of a reading before the history counts it: which
// of its play is handed over, and which is known or in doubt already.
import { DAY } from "../shared/time";
import type { ImportChoices } from "./choices";
import { type EditedPlay, editedThere } from "./edited";
import { elsewhere, type HeldElsewhere } from "./elsewhere";
import { linkedByHand } from "./games";
import type { ImportEngine } from "./importer";
import { type Asked, recentOf } from "./outcomes";
import { type DatedPlan, planOf } from "./plan";
import type { SourceReading, SourceSession } from "./reading";
import { type Brought, broughtBefore, type GonePlay, goneThere, goneToTell } from "./repeats";
import { givenAt, stays, type TotalCheck, totalChecks } from "./totals";
import type { Turn } from "./turns";

type Planned = DatedPlan["sessions"];

/** The history an import is checked against. */
export type Held = NonNullable<ReturnType<ImportEngine["historyView"]>>;

/** When and how far back the engine's history matches, as its own preview does. */
export function askedOf(engine: ImportEngine, now: number): Asked {
  const { retentionDays, historyDays } = engine.state.get();
  const kept = Math.max(historyDays, retentionDays);
  return { now, tzOffsetMin: 0, oldest: now - kept * DAY, whole: now - retentionDays * DAY };
}

/** The games of this device the file has play of, and its play still to link. */
function playIn({ games, sessions }: SourceReading) {
  const appIds = new Map(games.map((game) => [game.key, game.appId]));
  const appIdOf = (s: SourceSession) => appIds.get(s.game) ?? null;
  return {
    played: new Set(sessions.map(appIdOf)),
    unlinked: sessions.filter((s) => appIdOf(s) === null),
  };
}

export interface Settled {
  /** The file's play of the games this device knows. */
  readonly all: DatedPlan;
  /** What goes to the history. */
  readonly plan: DatedPlan;
  /** Sessions here already from another import. */
  readonly same: Planned;
  /** Sessions in doubt that the history is not asked about. */
  readonly doubtful: Planned;
  /** Sessions the user's choice of a date keeps from going in. */
  readonly skipped: Planned;
  readonly elsewhere: HeldElsewhere;
  readonly edited: readonly EditedPlay[];
  readonly totals: readonly TotalCheck[];
  /** What the source brought before, and what of it the file lacks. */
  readonly before: Brought;
  readonly gone: readonly GonePlay[];
}

export async function settle(
  engine: ImportEngine,
  read: SourceReading,
  choices: ImportChoices,
  { now, view }: Held,
  turn: Turn,
): Promise<Settled> {
  const all = planOf(read, choices.withoutTotals);
  const movable = linkedByHand(read.games);
  const earlier = view.earlier ?? [];
  const links = { movable, totals: planOf(read).totals };
  const totals = totalChecks(all, earlier, now, choices.withTotals, links);
  const staying = new Set(totals.filter((t) => stays(t.outcome)).map((t) => t.appId));
  await turn();
  const before = broughtBefore(read, view);
  const moved = all.sessions.flatMap((s) => {
    const game = before.gameOf(s) ?? s.appId;
    return game === s.appId ? [] : [{ s, appId: s.appId, before: game }];
  });
  const { same, doubtful, rest } = elsewhere(all, view, new Set(moved.map(({ s }) => s)));
  await turn();
  const madeAt = Math.min(read.takenAt ?? now, now);
  const gone = goneThere(read, all, before, madeAt);
  await turn();
  const asked = askedOf(engine, now);
  const compared = { gone, before, movable, moved, ...playIn(read) };
  const edited = editedThere(rest, compared, view, asked, choices.withEdited);
  await turn();
  const inDoubt = new Set(edited.doubtful);
  const plan = {
    ...all,
    ...givenAt(all, earlier),
    sessions: rest.filter((s) => !inDoubt.has(s)),
    totals: all.totals.filter((total) => !staying.has(total.appId)),
  };
  const recent = recentOf(plan, choices.since ?? 0, view, asked);
  return {
    all,
    plan: { ...plan, sessions: recent.sessions },
    same,
    doubtful: [...doubtful, ...edited.doubtful, ...recent.doubtful],
    skipped: recent.skipped,
    elsewhere: { same: same.length, doubtful: doubtful.length },
    edited: edited.pairs,
    totals,
    before,
    gone: goneToTell(read, gone, before, madeAt),
  };
}
