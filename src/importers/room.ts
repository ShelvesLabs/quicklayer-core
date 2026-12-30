// Whether the history has room for what a plan adds, and how much of it fits. The history judges
// a plan whole, which takes long for a large one, so its newest sessions are asked about first.
import type { ImportPreview } from "../history/preview";
import type { PlanRefusal } from "../history/plan";
import { chosen, type ImportChoices } from "./choices";
import type { ImportEngine } from "./importer";
import type { DatedPlan } from "./plan";
import type { SourceReading } from "./reading";
import { settle } from "./settled";
import { inOrder } from "./stretches";
import { type Turn, turns } from "./turns";

const FIRST_PART = 2000;
const GROWTH = 4;

const partSince = (plan: DatedPlan, since: number): DatedPlan => ({
  ...plan,
  sessions: plan.sessions.filter((s) => s.start >= since),
});

/** The start of the `count`th session from the newest. */
const startOf = (sorted: DatedPlan["sessions"], count: number) =>
  sorted[sorted.length - count].start;

/** The engine's preview of a plan. One with no room is refused by its newest part, soon. */
export async function previewed(
  engine: ImportEngine,
  plan: DatedPlan,
  turn: Turn,
): Promise<ImportPreview | PlanRefusal | null> {
  const sorted = inOrder(plan.sessions);
  for (let size = FIRST_PART; size < sorted.length; size *= GROWTH) {
    const part = engine.previewPlan(partSince(plan, startOf(sorted, size)));
    if (part === "too-large") return part;
    await turn();
  }
  return engine.previewPlan(plan);
}

/**
 * How much of a file fits in the history.
 * @since 0.3.0
 */
export interface ImportRoom {
  /** The start of the oldest session that fits with every one after it, in ms since the epoch:
   *  the `since` to choose. Null when none fits. */
  readonly since: number | null;
  /** How many sessions go in from then on. */
  readonly sessions: number;
}

/** The room a plan's sessions from `since` on would take; null when they do not fit. */
function roomSince(engine: ImportEngine, plan: DatedPlan, since: number): ImportRoom | null {
  const part = engine.previewPlan(partSince(plan, since));
  const isRefused = part === null || typeof part === "string";
  return isRefused ? null : { since, sessions: part.sessions.added };
}

/** How close to the most that fits the answer is: one part in this many of it. */
const CLOSENESS = 32;

/** The next count to ask about: twice what fits until something does not, then half way. */
const nextCount = (fits: number, over: number) =>
  Math.min(Math.max(FIRST_PART, fits * 2), (fits + over) >> 1);

/**
 * How much of a reading the history has room for, the newest first, for one {@link checkImport}
 * refused as `too-large`: check it again with `since` among the choices to bring that part.
 * Changes nothing.
 * @since 0.3.0
 */
export async function roomFor(
  engine: ImportEngine,
  reading: SourceReading,
  choices: ImportChoices = {},
): Promise<ImportRoom | "not-ready"> {
  const held = engine.historyView();
  if (held === null) return "not-ready";
  const turn = turns();
  const { plan } = await settle(engine, chosen(reading, choices), choices, held, turn);
  const sorted = inOrder(plan.sessions);
  let room: ImportRoom = { since: null, sessions: 0 };
  let [fits, over] = [0, sorted.length + 1];
  while (over - fits > Math.max(1, fits / CLOSENESS)) {
    const count = nextCount(fits, over);
    const found = roomSince(engine, plan, startOf(sorted, count));
    if (found) [fits, room] = [count, found];
    else over = count;
    await turn();
  }
  return room;
}
