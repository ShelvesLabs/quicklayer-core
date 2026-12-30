// An import of another program's file, one stage after another: the file is opened, recognized
// and read, what it would bring is checked, and only then is it stored; the last stage takes it
// back. Each stage takes what the one before gave, so none is skipped.
import type { ChangeOptions, ImportOutcome } from "../engine/engine";
import type { PointOutcome, RestorePoint } from "../engine/points";
import { MAX_PLAN_ITEMS, type PlanRefusal } from "../history/plan";
import type { MergeReport } from "../history/store";
import type { ImportCheck } from "./check";
import type {
  HistoryImporter,
  ImportEngine,
  ImportRefusal,
  KnownFile,
  ReadContext,
} from "./importer";
import { readingOf, type SourceReading, type StayedOut } from "./reading";
import { orDamaged } from "./recognition";
import { sound } from "./sound";

/**
 * Whether a file of this name may be read for the importer. Ask before the file is opened, for
 * its own name and for the name a link leads to: some names are refused whatever they hold.
 * @since 0.3.0
 */
export const opensName = (importer: HistoryImporter, name: string): boolean =>
  !importer.neverOpens.includes(name.trim().toLowerCase());

/**
 * A file's text, within its importer's size.
 * @since 0.3.0
 */
export interface OpenImport {
  /** The importer of the program the user chose. */
  readonly importer: HistoryImporter;
  /** The text of the file the user picked. */
  readonly text: string;
}

/**
 * First stage: takes the text the edition read from the file the user picked, once
 * {@link opensName} let it.
 * @since 0.3.0
 * @example
 * const open = openImport(text, importer);
 * const known = typeof open === "string" ? open : recognizeImport(open);
 */
export function openImport(text: string, importer: HistoryImporter): OpenImport | ImportRefusal {
  return text.length > importer.maxChars ? "too-large" : { importer, text };
}

/**
 * A file its importer knows.
 * @since 0.3.0
 */
export interface RecognizedImport extends KnownFile {
  /** The importer that knows it. */
  readonly importer: HistoryImporter;
}

/**
 * Second stage: whether the file is one of the importer's program, and in which version.
 * @since 0.3.0
 */
export function recognizeImport({ importer, text }: OpenImport): RecognizedImport | ImportRefusal {
  const known = orDamaged(() => importer.recognize(text));
  if (typeof known === "string") return known;
  return { importer, version: known.version, rows: () => orDamaged(() => known.rows()) };
}

/**
 * Third stage: what the file holds, under the rules every source follows. A file with more
 * sessions and changes to totals than {@link MAX_PLAN_ITEMS} is refused whole.
 * @since 0.3.0
 */
export async function readImport(
  file: RecognizedImport,
  context: ReadContext,
): Promise<SourceReading | ImportRefusal> {
  const rows = file.rows();
  if (typeof rows === "string") return rows;
  if (rows.sessions.length + rows.totals.length > MAX_PLAN_ITEMS) return "too-many";
  const account = rows.account === undefined ? null : await context.account(rows.account);
  const shortcuts = (await context.shortcuts()) ?? [];
  const as = { account, timeZone: context.timeZone, shortcuts };
  return readingOf(file.importer.origin, sound(rows), as);
}

/**
 * What a stored import did.
 * @since 0.3.0
 */
export interface ImportDone {
  /** What the history added; it matched the plan again as it wrote. */
  readonly report: MergeReport;
  /** How many games' totals with no date it kept. */
  readonly totals: number;
  /** The restore point taken before it, which undoes it; null where none was kept. */
  readonly restorePoint: RestorePoint | null;
  /** Everything that stayed out, by reason: what is in doubt as the history counted it when it
   *  wrote, the rest as checked. */
  readonly stayedOut: readonly StayedOut[];
}

/**
 * Why an import stored nothing: one of the history's reasons, or its time zone could not be kept.
 * @since 0.3.0
 */
export type StoreRefusal = Exclude<ImportOutcome | PlanRefusal, MergeReport> | "zone-not-kept";

/**
 * How an import is stored.
 * @since 0.3.0
 */
export interface StoreOptions extends ChangeOptions {
  /**
   * Keeps the import's time zone where every later import reads it; false when it could not.
   * Asked before anything is stored, for a file with local times only.
   */
  keepTimeZone?(timeZone: string): Promise<boolean>;
}

/** A file read by a time zone is stored only once that zone is kept: a later file has to be read
 *  by the same one, or the same session would come back at another time. */
async function zoneKept(check: ImportCheck, options: StoreOptions): Promise<boolean> {
  if (!check.timeZone) return true;
  return (await options.keepTimeZone?.(check.timeZone)) ?? false;
}

function stayedOutOf(check: ImportCheck, report: MergeReport): StayedOut[] {
  const sure = check.stayedOut.filter((out) => out.reason !== "doubtful");
  const keptBack = check.sessions.doubtful - check.whole.sessions.doubtful;
  const doubtful = (report.doubtful ?? 0) + keptBack;
  return doubtful > 0 ? [...sure, { reason: "doubtful", count: doubtful }] : sure;
}

const pointsOf = async (engine: ImportEngine) => (await engine.restorePoints()) ?? [];

/** The one automatic point taken since `before`; with none or several, none is sure to be it. */
async function pointSince(
  engine: ImportEngine,
  before: ReadonlySet<string>,
): Promise<RestorePoint | null> {
  const fresh = (await pointsOf(engine)).filter((p) => p.made === "automatic" && !before.has(p.id));
  return fresh.length === 1 ? fresh[0] : null;
}

/**
 * Fifth stage, after {@link checkImport}: stores what was checked, in one write after the
 * history's restore point. Call it only once the user confirmed.
 * @since 0.3.0
 */
export async function storeImport(
  engine: ImportEngine,
  check: ImportCheck,
  options: StoreOptions = {},
): Promise<ImportDone | StoreRefusal> {
  if (!(await zoneKept(check, options))) return "zone-not-kept";
  const before = new Set((await pointsOf(engine)).map((p) => p.id));
  const report = await engine.importPlan(check.plan, options);
  if (typeof report === "string") return report;
  const restorePoint = await pointSince(engine, before);
  const totals = report.earlier ?? 0;
  return { report, totals, restorePoint, stayedOut: stayedOutOf(check, report) };
}

/**
 * Last stage: brings the history back to the restore point taken before the import. What was
 * recorded since goes with it; the engine saves a point of the history as it is first.
 * @since 0.3.0
 */
export async function undoImport(
  engine: ImportEngine,
  done: ImportDone,
  options?: ChangeOptions,
): Promise<PointOutcome | "cannot-undo"> {
  if (!done.restorePoint) return "cannot-undo";
  return engine.useRestorePoint(done.restorePoint.id, options);
}
