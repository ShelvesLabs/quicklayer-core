// An import told before it is stored: a pure read of what it brings against the history's view.
import { DAY } from "../shared/time";
import type { ExportFile } from "./import";
import { type Matched, matchFile, matchPlan } from "./match";
import { countNotes, newerNotes, type NoteRecord } from "./notes";
import {
  type ImportPlan,
  type LeftOut,
  type LeftOutReason,
  type PlannedTotal,
  type PlanRefusal,
  readPlan,
  type ReadPlan,
} from "./plan";
import { DEFAULT_RETENTION } from "./records";
import type { HistoryView } from "./store";

/**
 * How many entries of an import go in, are there already, or are in doubt and stay out: the same
 * account and game at the same time as play the history has.
 * @since 0.3.0
 */
export interface ImportCounts {
  /** Entries the history lacks. */
  readonly added: number;
  /** Entries it has. */
  readonly existing: number;
  /** Entries that may be play it has under another id. */
  readonly doubtful: number;
}

/**
 * A game of an import with no app id: nothing of it goes in until it is linked.
 * @since 0.3.0
 */
export interface UnlinkedGame {
  /** Its name in the source. */
  readonly name: string;
  /** Its sessions and days. */
  readonly entries: number;
  /** Their time, in ms. */
  readonly activeMs: number;
}

/**
 * What an import would do, before it does it.
 * @since 0.3.0
 */
export interface ImportPreview {
  /** The first start of what it brings, in ms since the epoch; null when it brings nothing. */
  readonly from: number | null;
  /** The last end, in ms since the epoch; null when it brings nothing. */
  readonly to: number | null;
  /** The games it has play of, by app id. */
  readonly games: readonly number[];
  /** The accounts it has play of; null stands for play of no known account. */
  readonly accounts: readonly (string | null)[];
  /** Its sessions. */
  readonly sessions: ImportCounts;
  /** Its folded days. */
  readonly days: ImportCounts;
  /** Sessions and days of another source, here now, that would go out in doubt: recorded play the
   *  import brings took place at the same time. */
  readonly displaced: number;
  /** Entries of either side that would stay or go out for a folded day with more sessions but not
   *  all of the same hours: which holds which cannot be told. */
  readonly unsure: number;
  /** Of the sessions that go in, those older than the history keeps whole: they become daily
   *  totals. Absent for none. */
  readonly folding?: number;
  /** Changes of the user's to bring: corrections and revisions the history lacks. Absent for
   *  none. */
  readonly revised?: number;
  /** States of games to bring: given, changed or cleared later than here. Absent for none. */
  readonly states?: number;
  /** Sessions here that would go out for good: the file says they were deleted elsewhere. Absent
   *  for none. */
  readonly removed?: number;
  /** What stays out, by reason. */
  readonly leftOut: readonly LeftOut[];
  /** The games still to link. */
  readonly unlinked: readonly UnlinkedGame[];
  /** The totals with no date, to be kept as earlier time; they never add to the sessions. */
  readonly totals: readonly PlannedTotal[];
}

/**
 * When and how a preview reads the history.
 * @since 0.3.0
 */
export interface PreviewOptions {
  /** Now, in ms since the epoch. */
  readonly now: number;
  /** The offset at `now`, with `Date#getTimezoneOffset` meaning; UTC when left out. */
  readonly tzOffsetMin?: number;
  /** Days the history keeps its daily totals; what is older stays out. */
  readonly aggregateDays?: number;
  /** Days the history keeps its sessions whole. */
  readonly retentionDays?: number;
}

type Rest = Pick<ReadPlan, "unlinked" | "totals" | "leftOut">;

function counted(leftOut: readonly LeftOut[]): LeftOut[] {
  const byReason = new Map<LeftOutReason, number>();
  for (const { reason, count } of leftOut)
    byReason.set(reason, (byReason.get(reason) ?? 0) + count);
  return [...byReason].filter(([, n]) => n > 0).map(([reason, count]) => ({ reason, count }));
}

function gamesToLink(items: ReadPlan["unlinked"]): UnlinkedGame[] {
  const byName = new Map<string, UnlinkedGame>();
  for (const { name = "", activeMs } of items) {
    const game = byName.get(name) ?? { name, entries: 0, activeMs: 0 };
    byName.set(name, {
      name,
      entries: game.entries + 1,
      activeMs: game.activeMs + activeMs,
    });
  }
  return [...byName.values()];
}

/** The preview of entries already matched. */
export function previewOf(matched: Matched, rest: Rest): ImportPreview {
  const { added, existing, doubtful } = matched;
  const piles = [added, existing, doubtful];
  const records = piles
    .flatMap((pile) => [...pile.sessions.map((s) => s.session), ...pile.daily])
    .sort((a, b) => a.start - b.start);
  const counts = (kind: "sessions" | "daily") => ({
    added: added[kind].length,
    existing: existing[kind].length,
    doubtful: doubtful[kind].length,
  });
  return {
    from: records[0]?.start ?? null,
    to: records.length > 0 ? records.reduce((last, r) => Math.max(last, r.end), 0) : null,
    games: [...new Set(records.map((r) => r.appId))],
    accounts: [...new Set(records.map((r) => r.account ?? null))],
    sessions: counts("sessions"),
    days: counts("daily"),
    displaced: matched.displaced,
    unsure: matched.unsure,
    ...(matched.folding > 0 && { folding: matched.folding }),
    ...(matched.revised > 0 && { revised: matched.revised }),
    ...(matched.removed > 0 && { removed: matched.removed }),
    leftOut: counted([...rest.leftOut, { reason: "too-old", count: matched.tooOld }]),
    unlinked: gamesToLink(rest.unlinked),
    totals: rest.totals,
  };
}

const scopeOf = (o: PreviewOptions) => ({
  tzOffsetMin: o.tzOffsetMin ?? 0,
  oldest: o.now - (o.aggregateDays ?? DEFAULT_RETENTION.aggregateDays) * DAY,
  whole: o.now - (o.retentionDays ?? DEFAULT_RETENTION.retentionDays) * DAY,
});

/** How many entries did not check. */
export const malformedIn = (leftOut: readonly LeftOut[]) =>
  leftOut.reduce((sum, { reason, count }) => sum + (reason === "malformed" ? count : 0), 0);

/** The states an own file would bring, when any: those given later than the ones held. */
export function statesIn(
  { notes = [] }: Pick<ExportFile, "notes">,
  held: readonly NoteRecord[],
): Pick<ImportPreview, "states"> {
  const { states } = countNotes(newerNotes(notes, held));
  return states === undefined ? {} : { states };
}

/** What of an own file is no entry to match. */
export const restOfFile = (file: ExportFile): Rest => ({
  unlinked: [],
  totals: file.earlier ?? [],
  leftOut: [{ reason: "malformed", count: file.malformed }],
});

/**
 * What importing a plan would do to the history in `view`, or why the plan is not used.
 * @since 0.3.0
 */
export function previewPlan(
  plan: ImportPlan,
  view: HistoryView,
  options: PreviewOptions,
): ImportPreview | PlanRefusal {
  const read = readPlan(plan, options.now);
  if (typeof read === "string") return read;
  return previewOf(matchPlan(read.file, view, scopeOf(options)), read);
}

/**
 * What importing QuickLayer's own file, as `readExport` gives it, would do to the history in `view`.
 * @since 0.3.0
 */
export function previewFile(
  file: ExportFile,
  view: HistoryView,
  options: PreviewOptions,
): ImportPreview {
  const preview = previewOf(matchFile(file, view, scopeOf(options)), restOfFile(file));
  return { ...preview, ...statesIn(file, view.notes?.records ?? []) };
}
