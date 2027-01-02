import type { Clock as DataClock, Data } from "@shelveslabs/data";
import {
  type BackupContents,
  type BackupFile,
  type BackupRefusal,
  backupFile,
  backupHistory,
  readBackup,
} from "../history/backup";
import type { CsvLimit } from "../history/csv";
import { type CsvTableName, exportCsv, readSessionsCsv } from "../history/csv-export";
import { exportHistory } from "../history/export";
import { type ExportFile, readExport } from "../history/import";
import { type GameState, type NoteRecord, readNotes } from "../history/notes";
import { patientPlaces, patientReads, ReadTries } from "../history/patient";
import type { ImportPlan, PlanRefusal } from "../history/plan";
import type { ImportPreview } from "../history/preview";
import type { RevisionOutcome, RevisionPreview } from "../history/propose";
import { type SessionChange, sessionsOf } from "../history/revisions";
import { type HistoryView, HistoryStore, type MergeReport } from "../history/store";
import { fileReassigned } from "../history/reassign";
import { type HandedFile, since } from "../history/twice";
import {
  type DataPlaces,
  type KeyValue,
  openHistoryData,
  type SettingsValues,
} from "../history/storage";
import {
  DEFAULT_RETENTION,
  type Migrations,
  type RetentionPolicy,
  type StoreStatus,
} from "../history/records";
import { rank, type RankerOptions, type RankResult } from "../ranking/ranker";
import { type PowerSample, type PowerSource, type PowerSupply, powerSample } from "../power/power";
import type { BuilderOptions, Session } from "../sessions/sessions";
import { type CaptureSignal, type InputState, isHexId, type RawEvent } from "../sessions/events";
import { createStore, type Store } from "../shared/store";
import { DAY, dayIndex, MINUTE } from "../shared/time";
import {
  currentSession,
  emptySummary,
  gameDetail,
  summarize,
  type CurrentSession,
  type DayRange,
  type GameDetail,
  type PeriodSummary,
  type SummarySpan,
} from "../stats/summary";
import {
  listPoints,
  type PointOutcome,
  removePoint,
  type RestorePoint,
  restoreFirst,
  settingsInPoints,
  type PointSettings,
  takePoint,
} from "./points";
import { DEFAULT_ENGINE_SETTINGS, type EngineSettings, engineSettings } from "./settings";

// Event-driven: work happens when a signal arrives. The only timer is the checkpoint, armed only
// while a game runs, and the battery and the power are read only beside a signal. Idle, focus and
// a change of supply stay in memory until the next checkpoint, start, stop or other signal writes
// the log.

/** `persistent`: kept across restarts; `memory`: until the edition restarts. */
export type StorageKind = "persistent" | "memory";
/**
 * `starting` until the source answers; `running` while it records; `paused` when the user paused it; `unavailable` when the source cannot read signals here.
 */
export type CaptureState = "starting" | "running" | "paused" | "unavailable";

/**
 * What a view needs to draw around the data: the capture, the storage and the history's health.
 */
export interface EngineState {
  /** True once the history is open and the first read is done. */
  readonly ready: boolean;
  /** Where the capture is. */
  readonly capture: CaptureState;
  /** The capture source's `id`, or null when there is none. */
  readonly sourceId: string | null;
  /** Whether the history survives a restart. */
  readonly storage: StorageKind;
  /** Whether the history reads and writes normally. */
  readonly storeStatus: StoreStatus;
  /** True while the user has capture paused. */
  readonly paused: boolean;
  /**
   * When the user last paused or resumed it, in ms since the epoch; 0 for never.
   * @since 0.3.0
   */
  readonly pausedAt: number;
  /**
   * When the user last deleted the history, here or in another edition on this device; 0 for never.
   * @since 0.3.0
   */
  readonly deletedAt: number;
  /** Finished sessions in the last 30 days. */
  readonly sessions30: number;
  /** True while a game is running. */
  readonly gameRunning: boolean;
  /** Days finished sessions are kept in full before they fold into daily totals. */
  readonly retentionDays: number;
  /** How far back daily totals go, in days. */
  readonly historyDays: number;
  /** The signed-in account, or null while it is not known. */
  readonly account: string | null;
  /** Whose play the statistics showed last: the choice is kept with the history. */
  readonly scope: AccountScope;
  /** The names accounts had while signed in here, by id; kept on this device only. */
  readonly accountNames: Readonly<Record<string, string>>;
  /** The history's size as last measured, in bytes; 0 until it is open. */
  readonly historyBytes: number;
  /** The last signal could not be stored; cleared when one is. */
  readonly saveFailed: boolean;
  /**
   * Revisions dropped since the start because their sessions were no longer in the history: a
   * version that does not know them folded those as observed. Absent for none.
   * @since 0.3.0
   */
  readonly orphanedRevisions?: number;
  /** Grows with every change of the history; a view re-reads when it moves. */
  readonly revision: number;
}

/** What `createEngine` needs. Storage, clock and scheduler are required; the rest is optional. */
export interface EngineOptions {
  /** Where the history is kept. */
  readonly kv: KeyValue;
  /** Whether `kv` survives a restart; shown to the user. */
  readonly storage: StorageKind;
  /** Where signals come from, or null to run without capture. */
  readonly source: CaptureSource | null;
  /** The signed-in account, where the platform tells it. */
  readonly account?: AccountSource;
  /** The battery, where the platform reads it. */
  readonly battery?: BatterySource;
  /**
   * The power, where the platform reads more of it than the battery's level; read in place of
   * `battery`, at the same moments, and the session's battery comes from it.
   * @since 0.3.0
   */
  readonly power?: PowerSource;
  /**
   * The player's input, where the platform reads the input devices; the time with and without it
   * comes from here in place of the source's idle state.
   * @since 0.3.0
   */
  readonly input?: InputSource;
  /** Wall and monotonic time, and the time zone. */
  readonly clock: Clock;
  /** The one timer the engine arms, only while a game runs. */
  readonly scheduler: Scheduler;
  /** Starting settings; missing ones take `DEFAULT_ENGINE_SETTINGS`. */
  readonly settings?: Partial<EngineSettings>;
  /**
   * How often a running game is written down, in ms; never below `MIN_CHECKPOINT_MS`. Defaults to `DEFAULT_CHECKPOINT_MS`.
   */
  readonly checkpointMs?: number;
  /** Overrides of the ranking's options. */
  readonly ranker?: Partial<RankerOptions>;
  /** Steps added to the built-in ones, for a history of an older schema. */
  readonly migrations?: Migrations;
  /** Runs before the live capture starts (a preview seeds a scenario here). */
  readonly beforeCapture?: (history: HistoryStore, now: number) => Promise<void>;
  /**
   * Called with where it happened and what was thrown; the engine goes on. Without it errors are dropped.
   */
  readonly onError?: (where: string, error: unknown) => void;
  /** Where restore points are kept and the settings a full backup carries; each optional. */
  readonly data?: Omit<DataPlaces, "clock">;
}

/** A restore point offered before a history that does not read is started over. */
export interface RecoveryState {
  /** The restore point on offer, or null when there is none. */
  readonly offer: RestorePoint | null;
  /** The offer was taken, but no restore point of the history as it is could be saved first. */
  readonly noRestorePoint?: boolean;
}

/** What a backup would bring back: its own counts, and whether it can set the settings. */
export interface BackupPreview {
  /** When the backup was taken, in ms since the epoch. */
  readonly createdAt: number;
  /** Sessions in the backup. */
  readonly sessions: number;
  /** Daily totals in the backup. */
  readonly daily: number;
  /**
   * Entries that would stay or go out in doubt; absent for none.
   * @since 0.3.0
   */
  readonly doubtful?: number;
  /**
   * Sessions older than this device keeps whole: under its settings they become daily totals.
   * Absent for none.
   * @since 0.3.0
   */
  readonly folding?: number;
  /**
   * Sessions here that would go out for good: the backup says they were deleted. Absent for none.
   * @since 0.3.0
   */
  readonly removed?: number;
  /** True when the backup holds settings and this edition can set them. */
  readonly settings: boolean;
}

/** Lets a change go on when no restore point could be saved, once the user has confirmed it. */
export interface ChangeOptions {
  /** Goes on when no restore point could be saved first. Set it only after the user confirms. */
  readonly withoutRestorePoint?: boolean;
}

/**
 * A history as one edition hands it to another on the same device.
 * @since 0.3.0
 */
export interface HandedHistory {
  /** The history file. */
  readonly text: string;
  /** The states and notes, which the file does not carry. */
  readonly notes?: readonly NoteRecord[];
  /** The signed-in account as the edition names it: null while it is not known, and left out where
   *  the edition reads none. */
  readonly account?: string | null;
  /** When the user last deleted the history there. */
  readonly deletedAt?: number;
  /** The device id of its own sessions. */
  readonly device?: string;
}

/** What restoring a backup did, or why it changed nothing. */
export type RestoreOutcome =
  (MergeReport & { readonly settings: boolean }) | BackupRefusal | "read-only" | "no-restore-point";

/** The shortest checkpoint, in ms. */
export const MIN_CHECKPOINT_MS = MINUTE;
/** How often a running game is written down by default, in ms. */
export const DEFAULT_CHECKPOINT_MS = 5 * MINUTE;

/** Whose play a summary or a detail counts: the account signed in now, one account the history
 *  knows, or every account on the device. */
export type AccountScope = "signed-in" | "device" | { readonly account: string };

/**
 * The core's single entry: reads are synchronous and cached, changes are async and return what they did.
 */
export interface Engine {
  /** Observable state for views. */
  readonly state: Store<EngineState>;
  /** Opens the history and starts the capture. Resolves when the first read is ready. */
  start(): Promise<void>;
  /** Ranks the history as of now. Synchronous and cheap: call it when the cards render. */
  rankNow(): RankResult;
  /** The session running now, or null; synchronous, cached like the ranking. */
  current(): CurrentSession | null;
  /** The local calendar day of now (`dayIndex`). */
  today(): number;
  /** A period's or range's totals and games, of every account unless `scope` says otherwise. */
  summary(span: SummarySpan, scope?: AccountScope): PeriodSummary;
  /** One game's sessions and folded days in a period or range. */
  detail(appId: number, span: SummarySpan, scope?: AccountScope): GameDetail;
  /** The accounts the history has play of, in the order each first played. */
  accounts(): readonly string[];
  /** Keeps whose play the statistics show, for the next time they open. */
  chooseScope(scope: AccountScope): Promise<void>;
  /** The history as of now, with the time it was read; null before it opens. */
  historyView(): { readonly now: number; readonly view: HistoryView } | null;
  /** Sets a closed session's active time; false when refused. */
  correct(sessionId: string, activeMs: number): Promise<boolean>;
  /**
   * Takes back what `correct` set for a session; false when there is nothing to.
   * @since 0.3.0
   */
  uncorrect(sessionId: string): Promise<boolean>;
  /**
   * Changes closed sessions beside what was observed, or says why not. The `undo` change takes a
   * revision back. A change of several sessions at once takes a restore point first.
   * @since 0.3.0
   */
  revise(change: SessionChange, options?: ChangeOptions): Promise<RevisionOutcome>;
  /**
   * What `revise` would answer, changing nothing; null before the history opens.
   * @since 0.3.0
   */
  previewRevision(change: SessionChange): RevisionPreview | null;
  /**
   * Deletes sessions for good, after a restore point: nothing brings them back but it. False when
   * one is unknown, still going on or a part of a split one, or no restore point could be taken.
   * @since 0.3.0
   */
  removeForGood(sessionIds: readonly string[], options?: ChangeOptions): Promise<boolean>;
  /**
   * Gives a game one of the states, or none with null; false when refused. The account is the one
   * signed in when left out, and none for null.
   * @since 0.3.0
   */
  setGameState(appId: number, state: GameState | null, account?: string | null): Promise<boolean>;
  /**
   * Writes the note of a game or of a closed session, an empty text removing it; false when
   * refused. A game's account is the one signed in when left out, and none for null.
   * @since 0.3.0
   */
  setNote(
    of: { readonly appId: number; readonly account?: string | null } | { readonly session: string },
    text: string,
  ): Promise<boolean>;
  /** The history as a file to save, or null before the history opens. */
  exportFile(): { readonly name: string; readonly text: string } | null;
  /**
   * One table of the history as a CSV file to save, or null before the history opens.
   * @since 0.3.0
   */
  exportCsv(table: CsvTableName): { readonly name: string; readonly text: string } | null;
  /** Merges an export's text into the history: the history file or the sessions' CSV. */
  importText(text: string, options?: ChangeOptions): Promise<ImportOutcome>;
  /**
   * The history for another edition on this device to `join`, or null before the history opens. The
   * games still open stay out, unless `open` asks for them as they are now.
   * @since 0.3.0
   */
  handed(options?: { readonly open?: boolean }): HandedHistory | null;
  /**
   * Brings the play another edition on this device recorded, with no restore point: of a play both
   * have, the fuller record stays, and what the user deleted in either does not come back.
   *
   * @returns False when a part is to be joined again later, since a session here may still go on.
   * @since 0.3.0
   */
  join(history: HandedHistory): Promise<boolean>;
  /**
   * What importing an export's text would do, changing nothing.
   * @since 0.3.0
   */
  previewText(text: string): ImportPreview | "unreadable" | CsvLimit;
  /**
   * What importing a plan would do, changing nothing, or why it is not used; null before the
   * history opens.
   * @since 0.3.0
   */
  previewPlan(plan: ImportPlan): ImportPreview | PlanRefusal | null;
  /**
   * Adds what a plan brings and the history lacks, in one write after its restore point. What is
   * in doubt stays out, and a plan refused takes no restore point.
   * @since 0.3.0
   */
  importPlan(plan: ImportPlan, options?: ChangeOptions): Promise<ImportOutcome | PlanRefusal>;
  /** The full backup as a file to save, or why there is none; null before the history opens. */
  backupFile(): Promise<BackupFile | null>;
  /** What restoring a backup's text would bring back, or why it cannot be read. */
  previewImport(text: string): Promise<BackupPreview | BackupRefusal>;
  /** Merges a backup's history in; its settings replace the edition's only when asked. */
  restoreBackup(
    text: string,
    options?: ChangeOptions & { readonly settings?: boolean },
  ): Promise<RestoreOutcome>;
  /** The restore points, newest first; null where the edition keeps none. */
  restorePoints(): Promise<readonly RestorePoint[] | null>;
  /**
   * Saves a restore point by hand, kept until removed. False when the edition keeps none or saving failed.
   */
  makeRestorePoint(): Promise<boolean>;
  /** Removes a restore point by its id. False when it is not there. */
  removeRestorePoint(id: string): Promise<boolean>;
  /** Brings the history back to a restore point, after saving one of the history as it is. */
  useRestorePoint(id: string, options?: ChangeOptions): Promise<PointOutcome>;
  /** The settings of the newest restore point that holds them, changing nothing. */
  settingsInRestorePoints(): Promise<PointSettings | null>;
  /** The restore point offered at start when the history does not read. */
  readonly recovery: Store<RecoveryState>;
  /** Restores the offered point, or starts the history over; then the engine starts. When no
   *  restore point of the history as it is can be saved first, the offer stays, marked. */
  answerRecovery(restore: boolean, options?: ChangeOptions): Promise<void>;
  /** Pauses or resumes the capture; the choice is kept across restarts, with when it was made: now,
   *  when left out. What is played while paused stays out of the history. */
  setPaused(paused: boolean, at?: number): Promise<void>;
  /** Deletes the history, as of `at` or of now; false when no restore point could be taken. */
  purge(options?: ChangeOptions & { readonly at?: number }): Promise<boolean>;
  /** Applies changed settings; the cards and summaries are read again. */
  updateSettings(settings: Partial<EngineSettings>): void;
  /** Stops capture, clears the timer, ends the run cleanly. Safe to call twice. */
  dispose(): Promise<void>;
}

/** A session is all the time its game is open with the device awake: a sleep or the game's end
 *  ends it, never its length, and time without input counts unless the game leaves it out. */
function builderOptions(settings: EngineSettings): Partial<BuilderOptions> {
  return {
    minSessionMs: Math.max(1, settings.minSessionMinutes) * MINUTE,
    mergeGapMs: Math.min(10, Math.max(1, settings.mergeGapMinutes)) * MINUTE,
    maxSessionMs: Number.POSITIVE_INFINITY,
    idleCountedMs: Number.POSITIVE_INFINITY,
    idleLeftOut: settings.idleLeftOut,
  };
}

/** Sessions kept whole past three months: more of them and more room, and the daily totals
 *  as long as the sessions. A year of heavy play takes about 1 MB. */
const LONG_RETENTION = { maxSessions: 20_000, quotaBytes: 4_000_000 };

function retention(settings: EngineSettings): Partial<RetentionPolicy> {
  const retentionDays = Math.max(1, settings.retentionDays);
  const room = retentionDays > 90 ? LONG_RETENTION : DEFAULT_RETENTION;
  return {
    retentionDays,
    aggregateDays: Math.max(DEFAULT_RETENTION.aggregateDays, retentionDays),
    maxSessions: room.maxSessions,
    quotaBytes: room.quotaBytes,
    keepEvents: settings.keepEvents === true,
  };
}

const HISTORY_DAYS = DEFAULT_RETENTION.aggregateDays;

/** The battery states on external power, charging or not: their samples count as charging. */
const ON_POWER: ReadonlySet<string> = new Set(["charging", "external"]);

/** The signals a battery sample follows; an app stop gets its sample first, while it still runs. */
const SAMPLED: ReadonlySet<string> = new Set(["app.start", "checkpoint", "resume"]);

/** The signals that only change how the time between events counts: they are written with the
 *  next event that is not one of them, so going idle and back rewrites nothing. */
const HELD: ReadonlySet<string> = new Set(["idle", "input", "focus", "power"]);

/** The signals of one power reading: the battery sample in it, as a battery source gives it, and
 *  the reading. A level under an unknown supply is no battery sample. */
function powerSignals(sample: PowerSample): CaptureSignal[] {
  const power: CaptureSignal = { kind: "power", ...sample };
  if (sample.level === undefined || sample.supply === "unknown") return [power];
  return [{ kind: "battery", level: sample.level, charging: sample.supply !== "battery" }, power];
}

/** One write for a signal and its battery sample, none for a held one. */
function saveAfter(store: HistoryStore, signal: CaptureSignal): Promise<void> {
  return HELD.has(signal.kind) ? Promise.resolve() : store.save();
}

/** Whether a battery sample follows this stored event. */
function sampledAfter(stored: RawEvent | null): boolean {
  return stored !== null && SAMPLED.has(stored.kind);
}

/** A range within the daily totals' horizon and never past today, its ends in order. */
function clampRange(range: DayRange, today: number): DayRange {
  const first = today - HISTORY_DAYS + 1;
  const fit = (day: number) => Math.min(today, Math.max(first, Math.round(day)));
  const [from, to] = [fit(range.from), fit(range.to)].sort((a, b) => a - b);
  return { from, to };
}

function spanKey(span: SummarySpan): string {
  return typeof span === "string" ? span : `${span.from}-${span.to}`;
}

// The play of one account: its sessions, open and closed, and its folded days.
function ofAccount(view: HistoryView, account: string | null): HistoryView {
  const its = <T extends { readonly account?: string }>(items: readonly T[]) =>
    items.filter((item) => (item.account ?? null) === account);
  return { ...view, sessions: its(view.sessions), open: its(view.open), daily: its(view.daily) };
}

// The cards follow the account signed in now, with the play kept before any account was known;
// with no account known, every account's play.
function forCards(view: HistoryView, account: string | null): HistoryView {
  if (account === null) return view;
  const its = <T extends { readonly account?: string }>(items: readonly T[]) =>
    items.filter((item) => item.account === undefined || item.account === account);
  return { ...view, sessions: its(view.sessions), open: its(view.open), daily: its(view.daily) };
}

/** The view with the games still open as sessions that end now. */
function endingNow(view: HistoryView): HistoryView {
  const ended = view.open.map((s): Session => {
    return { ...s, endReason: "recovered", flags: { ...s.flags, endUncertain: true } };
  });
  const { revised } = view;
  return {
    ...view,
    sessions: [...view.sessions, ...ended],
    ...(revised && { revised: { ...revised, observed: [...revised.observed, ...ended] } }),
  };
}

/** The accounts of the history's records, in the order each first played. */
function accountsOf(view: HistoryView): string[] {
  const records = [...view.daily, ...view.sessions, ...view.open].sort((a, b) => a.start - b.start);
  return [...new Set(records.flatMap((record) => record.account ?? []))];
}

/** The scope as the history keeps it: the two words, or the account's id. */
const scopeText = (scope: AccountScope) => (typeof scope === "string" ? scope : scope.account);

function scopeOf(text: string | undefined): AccountScope {
  if (text === "signed-in" || text === "device") return text;
  return isHexId(text) ? { account: text } : "signed-in";
}

/** Where the accounts' names are kept: beside the history, never in its files or backups. */
const NAMES_KEY = "account-names";
// When the user last deleted the history.
const DELETED_KEY = "deleted-at";

const isName = (name: unknown): name is string =>
  typeof name === "string" && name.trim() !== "" && name.length <= 64;

/** The kept names, each id and name checked. */
function readNames(stored: unknown): Record<string, string> {
  if (typeof stored !== "object" || stored === null) return {};
  return Object.fromEntries(
    Object.entries(stored).filter(([id, name]) => isHexId(id) && isName(name)),
  );
}

/** The engine's clock as the data library reads it. */
function dataClock(clock: Clock): DataClock {
  const timeZone = clock.timeZone?.();
  return {
    now: () => clock.now(),
    offsetMinutes: (at) => -clock.tzOffsetMin(at),
    ...(timeZone && { timeZone }),
  };
}

/** The local date of an instant, `YYYY-MM-DD`, for file names. */
function localDate(now: number, tzOffsetMin: number): string {
  return new Date(now - tzOffsetMin * MINUTE).toISOString().slice(0, 10);
}

interface BackupSettings {
  readonly values: Readonly<Record<string, unknown>>;
  readonly place: SettingsValues;
}

/** The settings the history is kept by, those the values have. */
function historySettings(values: Readonly<Record<string, unknown>>): Partial<EngineSettings> {
  const { retentionDays, minSessionMinutes } = engineSettings(values);
  return {
    ...(values.retentionDays !== undefined && { retentionDays }),
    ...(values.minSessionMinutes !== undefined && { minSessionMinutes }),
  };
}

/** Another edition's history, with the notes it gives beside its file. */
function readHanded({ text, notes, device }: HandedHistory): HandedFile | null {
  const file = readExport(text);
  return file && { ...file, device, ...(notes && { notes: readNotes(notes) }) };
}

const inDoubt = (found: ImportPreview | undefined) =>
  found ? found.sessions.doubtful + found.days.doubtful + found.displaced + found.unsure : 0;

const orNoPoint = (guarded: boolean): RevisionOutcome | null =>
  guarded ? null : { ok: false, reason: "no-restore-point" };

const goingIn = (found: ImportPreview | undefined) => ({
  folding: found?.folding ?? 0,
  removed: found?.removed ?? 0,
});

/** The entries of either file the history exports. */
const readText = (text: string) => readExport(text) ?? readSessionsCsv(text) ?? "unreadable";

type PreviewCounts = Readonly<Record<"doubtful" | "folding" | "removed", number>>;

/** The counts above none, each under its name. */
const counted = (counts: PreviewCounts): Partial<PreviewCounts> =>
  Object.fromEntries(Object.entries(counts).filter(([, count]) => count > 0));

function previewOf(
  contents: BackupContents,
  file: ExportFile | null,
  counts: PreviewCounts,
  canSet: boolean,
): BackupPreview {
  return {
    createdAt: contents.createdAt,
    sessions: file?.sessions.length ?? 0,
    daily: file?.daily.length ?? 0,
    ...counted(counts),
    settings: canSet && contents.settings !== undefined,
  };
}

/**
 * Builds the engine that joins capture, history, ranking and statistics through the ports in `options`. Nothing runs until `start()`; `dispose()` stops it.
 * @example
 * const engine = createEngine({
 *   kv: memoryKeyValue(),
 *   storage: "memory",
 *   source: null,
 *   clock: systemClock(),
 *   scheduler: systemScheduler(),
 * });
 * await engine.start();
 * engine.rankNow().cards; // []
 * await engine.dispose();
 */
export function createEngine(options: EngineOptions): Engine {
  const { clock, scheduler } = options;
  const checkpointMs = Math.max(MIN_CHECKPOINT_MS, options.checkpointMs ?? DEFAULT_CHECKPOINT_MS);
  const report = options.onError ?? (() => undefined);
  let settings: EngineSettings = { ...DEFAULT_ENGINE_SETTINGS, ...options.settings };
  let history: HistoryStore | null = null;
  let data: Data | null = null;
  let pointSettings: PointSettings["values"] | undefined;
  const places = options.data ?? {};
  const recovery = createStore<RecoveryState>({ offer: null });
  let handle: CaptureHandle | null = null;
  let offAccount: (() => void) | null = null;
  let offPower: (() => void) | null = null;
  let offInput: (() => void) | null = null;
  let supply: PowerSupply | null = null;
  // The newest event of the runs before this one. A restarted edition learns of the running game
  // dated by its first start, often inside the previous run; read at that date, the run's next
  // step would count that stretch a second time.
  let runFloor = Number.NEGATIVE_INFINITY;
  // The pause choice from the moment it is made; the history keeps it a little later.
  let chosen: boolean | null = null;
  let timer: unknown = null;
  let disposed = false;
  const reads = new ReadTries(scheduler);
  let pending: Promise<unknown> = Promise.resolve();
  // Every render asks again: each read is computed once per change and per minute.
  const cache = new Map<string, unknown>();
  let cachePrefix = "";
  const state = createStore<EngineState>({
    ready: false,
    capture: "starting",
    sourceId: options.source?.id ?? null,
    storage: options.storage,
    storeStatus: "ok",
    paused: false,
    pausedAt: 0,
    deletedAt: 0,
    sessions30: 0,
    gameRunning: false,
    retentionDays: settings.retentionDays,
    historyDays: HISTORY_DAYS,
    account: null,
    scope: "signed-in",
    accountNames: {},
    historyBytes: 0,
    saveFailed: false,
    revision: 0,
  });

  const viewAt = (store: HistoryStore, now: number) =>
    store.view(now, builderOptions(settings), clock.tzOffsetMin(now));

  const runningGames = () => (history ? viewAt(history, clock.now()).open.length : 0);

  function refresh(): void {
    if (!history) return;
    const now = clock.now();
    const view = viewAt(history, now);
    const since = now - 30 * DAY;
    const firstDay = dayIndex(since, clock.tzOffsetMin(now));
    const folded = view.daily.filter((d) => d.day >= firstDay).reduce((n, d) => n + d.sessions, 0);
    state.set({
      sessions30: view.sessions.filter((s) => s.start >= since).length + folded,
      gameRunning: view.open.length > 0,
      paused: history.paused,
      pausedAt: history.pausedAt,
      storeStatus: history.status,
      retentionDays: settings.retentionDays,
      revision: state.get().revision + 1,
    });
  }

  function wantsCheckpoint(): boolean {
    return (
      !disposed && history !== null && !history.paused && handle !== null && runningGames() > 0
    );
  }

  function checkpoint(): void {
    timer = null;
    void record({ kind: "checkpoint" });
  }

  function disarm(): void {
    scheduler.clearTimeout(timer);
    timer = null;
  }

  function arm(): void {
    const want = wantsCheckpoint();
    if (want === (timer !== null)) return;
    if (want) timer = scheduler.setTimeout(checkpoint, checkpointMs);
    else disarm();
  }

  // The signed-in scope follows the account: a change of account reads again.
  const scopeKey = (scope: AccountScope) =>
    scope === "signed-in" ? `${scope}:${state.get().account}` : scopeText(scope);

  function scoped(view: HistoryView, scope: AccountScope): HistoryView {
    if (scope === "device") return view;
    return ofAccount(view, scope === "signed-in" ? state.get().account : scope.account);
  }

  function memo<T>(name: string, compute: (now: number) => T): T {
    const now = clock.now();
    const prefix = `${state.get().revision}:${Math.floor(now / MINUTE)}`;
    if (prefix !== cachePrefix) {
      cachePrefix = prefix;
      cache.clear();
    }
    if (!cache.has(name)) cache.set(name, compute(now));
    return cache.get(name) as T;
  }

  async function compactNow(store: HistoryStore): Promise<void> {
    const now = clock.now();
    const report = await store.compact(now, builderOptions(settings), clock.tzOffsetMin(now));
    state.set({ historyBytes: report.bytes, ...orphanedWith(report.orphaned ?? 0) });
  }

  const orphanedWith = (more: number) =>
    more > 0 ? { orphanedRevisions: (state.get().orphanedRevisions ?? 0) + more } : {};

  const measure = (store: HistoryStore) => state.set({ historyBytes: store.bytes() });

  function powerNow(power: PowerSource): PowerSample {
    const sample = powerSample(power.current());
    supply = sample.supply;
    return sample;
  }

  /** What is read beside a signal: the battery's sample and, from a power source, its reading. */
  function samplesNow(): CaptureSignal[] {
    if (options.power) return powerSignals(powerNow(options.power));
    const reading = options.battery?.current();
    if (reading?.level === undefined) return [];
    return [{ kind: "battery", level: reading.level, charging: ON_POWER.has(reading.state) }];
  }

  async function sampleBattery(store: HistoryStore, at: number, mono: number): Promise<void> {
    if (disposed) return;
    for (const sample of samplesNow()) await store.append(sample, at, mono, true);
  }

  /** A change the source tells of is kept only during a game and when the supply is another. It
   *  carries its own moment: the writes ahead of it may take a while. */
  function supplyChanged(power: PowerSource): void {
    const before = supply;
    if (!state.get().gameRunning) return;
    const read = powerNow(power);
    if (read.supply === before) return;
    void record({ kind: "power", ...read, changed: true }, clock.now());
  }

  const stopsGame = (signal: CaptureSignal) =>
    signal.kind === "app.stop" && state.get().gameRunning;

  async function appendSampled(
    store: HistoryStore,
    signal: CaptureSignal,
    at: number,
    mono: number,
  ): Promise<void> {
    if (stopsGame(signal)) await sampleBattery(store, at, mono);
    const stored = await store.append(signal, at, mono, true);
    if (sampledAfter(stored)) await sampleBattery(store, at, mono);
    await saveAfter(store, signal);
  }

  async function recordNow(signal: CaptureSignal, at: number | undefined): Promise<void> {
    if (!history || disposed) return;
    await recordInto(history, signal, at);
  }

  async function recordInto(
    store: HistoryStore,
    signal: CaptureSignal,
    at: number | undefined,
  ): Promise<void> {
    const now = clock.now();
    const when = Math.max(Math.min(at ?? now, now), runFloor);
    const told = store.timely({ at: when, mono: clock.mono() - (now - when) });
    await appendSampled(store, signal, told.at, told.mono);
    if (disposed) return;
    if (signal.kind === "app.stop") await compactNow(store);
    refresh();
    arm();
  }

  function saved(): void {
    if (state.get().saveFailed) state.set({ saveFailed: false });
  }

  function failed(error: unknown): void {
    state.set({ saveFailed: true });
    report("capture", error);
  }

  function record(signal: CaptureSignal, at?: number): Promise<unknown> {
    pending = pending.then(() => recordNow(signal, at)).then(saved, failed);
    return pending;
  }

  /** Keeps the name the account has now, when the source tells one and it changed. */
  function keepName(account: AccountSource, id: string | null): void {
    const name = account.name?.()?.trim();
    const names = state.get().accountNames;
    if (id === null || !isName(name) || names[id] === name) return;
    const next = { ...names, [id]: name };
    state.set({ accountNames: next });
    options.kv.set(NAMES_KEY, next).catch((error) => report("account", error));
  }

  function followAccount(account: AccountSource): void {
    const recordAccount = (id: string | null) => {
      const known = isHexId(id) ? id : null;
      state.set({ account: known });
      keepName(account, known);
      void record({ kind: "account", id: known });
    };
    recordAccount(account.current());
    offAccount = account.onChange(recordAccount);
  }

  // A pause being lifted holds until the history takes events again.
  const isPaused = () => chosen === true || (history?.paused ?? false);

  /** Paused, the account is still followed: the others are told whose history this is. */
  function noCapture(): void {
    const paused = isPaused();
    if (paused && options.source && !offAccount && options.account) followAccount(options.account);
    state.set({ capture: paused ? "paused" : "unavailable" });
  }

  function startCapture(): void {
    const source = options.source;
    if (source && history && !isPaused()) listen(source);
    else noCapture();
  }

  function listen(source: CaptureSource): void {
    handle = source.start((signal, at) => void record(signal, at));
    // After the source's replay of the running apps, so their dated starts keep their own time.
    if (options.account) followAccount(options.account);
    followPower(options.power);
    offInput =
      options.input?.follow((input, at) => void record({ kind: "input", state: input }, at)) ??
      null;
    state.set({ capture: handle ? "running" : "unavailable" });
  }

  function followPower(power: PowerSource | undefined): void {
    offPower = power?.onChange?.(() => supplyChanged(power)) ?? null;
  }

  function stopCapture(): void {
    offAccount?.();
    offAccount = null;
    offPower?.();
    offPower = null;
    offInput?.();
    offInput = null;
    handle?.stop();
    handle = null;
    arm();
  }

  /** The history's own run starts, after a preview's seeding, before the live capture. */
  async function adopt(opened: HistoryStore): Promise<void> {
    opened.setPolicy(retention(settings));
    history = opened;
    chosen = null;
    const deletedAt = Number(await options.kv.get(DELETED_KEY)) || 0;
    runFloor = opened.lastAt ?? runFloor;
    notBefore(Math.max(deletedAt, opened.pausedAt));
    const { paused, pausedAt } = opened;
    state.set({ scope: scopeOf(opened.scope), deletedAt, paused, pausedAt });
    await opened.startRun();
    await compactNow(opened);
  }

  async function prepare(opened: HistoryStore): Promise<void> {
    await adopt(opened);
    if (options.beforeCapture) await options.beforeCapture(opened, clock.now());
  }

  /** The arguments a merge and its preview read the history with, as of now. */
  function asOfNow() {
    const now = clock.now();
    return [now, builderOptions(settings), clock.tzOffsetMin(now)] as const;
  }

  async function mergeFile(
    store: HistoryStore,
    file: ExportFile,
  ): Promise<MergeReport | "read-only"> {
    const merged = await store.merge(file, ...asOfNow());
    return merged ? told(store, merged) : "read-only";
  }

  async function importFile(
    store: HistoryStore,
    file: ExportFile,
    choice: ChangeOptions | undefined,
  ): Promise<ImportOutcome> {
    await pending;
    if (!(await guard(store, "pre-import", choice))) return "no-restore-point";
    return mergeFile(store, file);
  }

  /** The account signed in, null while the source cannot tell; undefined without a source. */
  function signedIn(): string | null | undefined {
    if (!options.account) return undefined;
    const id = options.account.current();
    return isHexId(id) ? id : null;
  }

  /** What another edition has of its signed-in account, in the name this one gives it; what came
   *  before either could tell is put right too. */
  async function inOwnName(
    store: HistoryStore,
    file: HandedFile,
    theirs: HandedHistory["account"],
  ): Promise<HandedFile> {
    const own = signedIn();
    if (!theirs || own === null || own === theirs) return file;
    if (await store.reassign(theirs, own)) changed(store);
    return fileReassigned(file, theirs, own);
  }

  /** Lets go of what the user deleted in another edition while this one did not hear of it. */
  async function forgetWith(store: HistoryStore, deletedAt: number): Promise<void> {
    if (deletedAt <= state.get().deletedAt) return;
    await store.forget(deletedAt, clock.now(), builderOptions(settings));
    await markDeleted(deletedAt);
    changed(store);
  }

  /** Nothing recorded from here on tells of play from before the instant. */
  function notBefore(at: number): void {
    runFloor = Math.max(runFloor, Math.min(at, clock.now()));
  }

  async function markDeleted(at: number): Promise<void> {
    state.set({ deletedAt: at });
    notBefore(at);
    await options.kv.set(DELETED_KEY, at).catch((error) => report("history", error));
  }

  async function joinNow(store: HistoryStore, from: HandedHistory, file: HandedFile) {
    await forgetWith(store, from.deletedAt ?? 0);
    const named = await inOwnName(store, file, from.account);
    const joined = await store.join(since(named, state.get().deletedAt), ...asOfNow());
    if (joined?.isNew) changed(store);
    return joined?.isWhole ?? true;
  }

  async function mergePlan(
    store: HistoryStore,
    plan: ImportPlan,
  ): Promise<ImportOutcome | PlanRefusal> {
    const merged = await store.mergePlan(plan, ...asOfNow());
    if (merged === null) return "read-only";
    return typeof merged === "string" ? merged : told(store, merged);
  }

  /** A plan refused stops before the restore point, so it leaves nothing at all. */
  async function applyPlan(
    store: HistoryStore,
    plan: ImportPlan,
    choice: ChangeOptions | undefined,
  ): Promise<ImportOutcome | PlanRefusal> {
    const preview = store.previewPlan(plan, ...asOfNow());
    if (typeof preview === "string") return preview;
    const guarded = await guard(store, "pre-import", choice);
    return guarded ? mergePlan(store, plan) : "no-restore-point";
  }

  function told(store: HistoryStore, merged: MergeReport): MergeReport {
    measure(store);
    const {
      sessions,
      daily,
      revised = 0,
      removed = 0,
      earlier = 0,
      states = 0,
      notes = 0,
    } = merged;
    if (sessions + daily + revised + removed + earlier + states + notes > 0) refresh();
    return merged;
  }

  /** A change refused stops before the restore point. */
  async function applyChange(
    store: HistoryStore,
    change: SessionChange,
    choice: ChangeOptions | undefined,
  ): Promise<RevisionOutcome> {
    const refused = await refusedFirst(store, change, choice);
    if (refused) return refused;
    const outcome = await store.revise(change, ...asOfNow());
    if (outcome.ok) changed(store);
    return outcome;
  }

  /** A change of several sessions is checked before its restore point, so that a refused one
   *  takes none; one of a single session takes none, and the revision alone checks it. */
  async function refusedFirst(
    store: HistoryStore,
    change: SessionChange,
    choice: ChangeOptions | undefined,
  ): Promise<RevisionOutcome | null> {
    const several = sessionsOf(change).length > 1;
    const preview = several ? store.previewRevision(change, ...asOfNow()) : null;
    if (preview?.ok !== true) return preview;
    return orNoPoint(await guard(store, "pre-operation", choice));
  }

  async function removeNow(
    store: HistoryStore,
    ids: readonly string[],
    choice: ChangeOptions | undefined,
  ): Promise<boolean> {
    if (!store.canRemove(ids, ...asOfNow())) return false;
    if (!(await guard(store, "pre-operation", choice))) return false;
    const removed = await store.removeForGood(ids, ...asOfNow());
    changed(store);
    return removed;
  }

  function changed(store: HistoryStore): void {
    measure(store);
    refresh();
  }

  /** The account a state or a note is of: the one signed in when it is not said, none for null. */
  const whose = (account: string | null | undefined) =>
    (account === undefined ? state.get().account : account) ?? undefined;

  /** A state or a note kept is read by every view. */
  async function noted(store: HistoryStore, kept: Promise<boolean>): Promise<boolean> {
    const done = await kept;
    if (done) changed(store);
    return done;
  }

  async function pauseCapture(store: HistoryStore, at: number): Promise<void> {
    await store.append({ kind: "run.stop", paused: true }, clock.now(), clock.mono());
    stopCapture();
    await store.setPaused(true, at);
    noCapture();
  }

  async function resumeCapture(store: HistoryStore, at: number): Promise<void> {
    await store.setPaused(false, at);
    // What was played while paused stays out.
    runFloor = clock.now();
    await store.startRun();
    stopCapture();
    startCapture();
  }

  /** The choice stays as it was, made later: what was played before a newer resume stays out. */
  async function renewChoice(store: HistoryStore, paused: boolean, at: number): Promise<void> {
    await store.setPaused(paused, at);
    if (!paused) notBefore(at);
  }

  const settlePause = (store: HistoryStore, paused: boolean, at: number) => {
    if (paused === store.paused) return renewChoice(store, paused, at);
    return paused ? pauseCapture(store, at) : resumeCapture(store, at);
  };

  const settingsPlace = (place: SettingsValues): SettingsValues => ({
    get: () => place.get(),
    set: (values) => {
      pointSettings = values;
    },
  });

  /** The stored history and the accounts' names, read as a host still coming up allows: each
   *  read is bounded and tried again. */
  async function readStored(): Promise<Data> {
    const kv = patientReads(options.kv, reads);
    const over = await openHistoryData(kv, {
      ...patientPlaces(places, reads),
      ...(places.settings && { settings: settingsPlace(places.settings) }),
      clock: dataClock(clock),
    });
    data = over;
    state.set({ accountNames: readNames(await kv.get(NAMES_KEY)) });
    return over;
  }

  /** `readStored`, or null once the engine is disposed: its reads stop with it. */
  async function openStored(): Promise<Data | null> {
    const over = await readStored().catch((error: unknown) => {
      if (!disposed) throw error;
      return null;
    });
    return disposed ? null : over;
  }

  /** Opens the history over the data library and starts capturing. */
  async function begin(over: Data): Promise<void> {
    const opened = await HistoryStore.open(options.kv, {
      policy: retention(settings),
      migrations: options.migrations,
      data: over,
    });
    if (disposed) return;
    await prepare(opened);
    if (disposed) return;
    state.set({ ready: true, account: signedIn() ?? null });
    startCapture();
    await pending;
    refresh();
    arm();
  }

  /** The newest restore point, when the history would not read and the edition keeps them. */
  async function offerAtOpen(over: Data): Promise<RestorePoint | null> {
    if (!places.restorePoints) return null;
    if ((await HistoryStore.inspect(over, options.migrations)) !== "reset") return null;
    return (await listPoints(over))[0] ?? null;
  }

  /** Answers the offer made at start; it stays, marked, when no point of the history as it is
   *  could be saved before restoring. */
  async function settleRecovery(
    over: Data,
    offer: RestorePoint,
    restore: boolean,
    choice: ChangeOptions,
  ): Promise<void> {
    recovery.set({ offer: null });
    const stopped = restore && (await recoverFrom(over, choice)) === "no-restore-point";
    if (stopped) return recovery.set({ offer, noRestorePoint: true });
    await begin(over);
  }

  /** Brings back the newest point that reads, for the offer made at start. */
  async function recoverFrom(over: Data, choice: ChangeOptions): Promise<PointOutcome> {
    const ids = (await listPoints(over)).map((point) => point.id);
    return restoreFirst(over, ids, choice.withoutRestorePoint);
  }

  /** A restore point before a step that changes the history; true where none is kept, or where
   *  the user chose to go on without one. */
  async function guard(
    store: HistoryStore,
    kind: "pre-import" | "pre-reset" | "pre-operation",
    options: ChangeOptions = {},
  ): Promise<boolean> {
    if (!places.restorePoints || !data || options.withoutRestorePoint) return true;
    await store.flush();
    return takePoint(data, kind);
  }

  /** Runs after every signal already recorded, and before the next. */
  function serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = pending.then(task);
    pending = run.catch((error) => report("history", error));
    return run;
  }

  /** The history again from what is stored, after a restore wrote it underneath. */
  async function reopen(over: Data): Promise<void> {
    const opened = await HistoryStore.open(options.kv, {
      policy: retention(settings),
      migrations: options.migrations,
      data: over,
    });
    await adopt(opened);
    refresh();
    arm();
  }

  /** A backup's history as its device showed it: with its settings, or what is known of them. */
  function historyIn(contents: BackupContents, now: number): Promise<ExportFile | null> {
    const kept = contents.settings ? engineSettings(contents.settings) : null;
    const minSessionMinutes =
      kept?.minSessionMinutes ??
      Math.min(settings.minSessionMinutes, DEFAULT_ENGINE_SETTINGS.minSessionMinutes);
    const mergeGapMinutes = kept?.mergeGapMinutes ?? DEFAULT_ENGINE_SETTINGS.mergeGapMinutes;
    const built = builderOptions({ ...settings, minSessionMinutes, mergeGapMinutes });
    return backupHistory(contents, now, clock.tzOffsetMin(now), built);
  }

  /** The backup's settings and where they go, when they were asked for and both exist. */
  function settingsAsked(contents: BackupContents, asked: boolean): BackupSettings | null {
    const [values, place] = [contents.settings, places.settings];
    return asked && values && place ? { values, place } : null;
  }

  async function restoreFrom(
    store: HistoryStore,
    contents: BackupContents,
    withSettings: boolean,
  ): Promise<RestoreOutcome> {
    const file = await historyIn(contents, clock.now());
    if (!file) return "unreadable";
    const asked = settingsAsked(contents, withSettings);
    return asked && store.writable ? restoreBoth(store, file, asked) : restoreHistory(store, file);
  }

  async function restoreHistory(store: HistoryStore, file: ExportFile): Promise<RestoreOutcome> {
    const merged = await mergeFile(store, file);
    return typeof merged === "string" ? merged : { ...merged, settings: false };
  }

  /**
   * The settings go first, or a history cut before them would open folding what just came back.
   * It joins keeping as many days as the backup or this device does, whichever is more. When it
   * cannot be kept, the settings go back to what they were. The other settings are the edition's
   * to give, as it does whenever they change.
   */
  async function restoreBoth(
    store: HistoryStore,
    file: ExportFile,
    { values, place }: BackupSettings,
  ): Promise<RestoreOutcome> {
    const stored = place.get();
    const before = {
      retentionDays: settings.retentionDays,
      minSessionMinutes: settings.minSessionMinutes,
    };
    const next = { ...before, ...historySettings(values) };
    const retentionDays = Math.max(before.retentionDays, next.retentionDays);
    try {
      await place.set(values);
      applySettings({ ...next, retentionDays });
      const restored = await restoreHistory(store, file);
      applySettings(next);
      return Object.assign(restored, { settings: true });
    } catch (error) {
      const undo = async () => place.set(stored ?? {});
      await undo().catch((failed) => report("settings", failed));
      applySettings(before);
      throw error;
    }
  }

  const exported = (view: HistoryView, now: number) =>
    exportHistory({ view, now, tzOffsetMin: clock.tzOffsetMin(now), timeZone: clock.timeZone?.() });

  // In one task, so no signal finds a log over its room before it is compacted.
  async function releaseEvents(store: HistoryStore): Promise<void> {
    if (!store.keepsEvents || settings.keepEvents) return;
    store.setPolicy(retention(settings));
    await compactNow(store);
  }

  function applySettings(next: Partial<EngineSettings>): void {
    settings = { ...settings, ...next };
    cache.clear();
    const store = history;
    const isReleased = store?.keepsEvents === true && !settings.keepEvents;
    store?.setPolicy({ ...retention(settings), ...(isReleased && { keepEvents: true }) });
    if (store && isReleased) void serialized(() => releaseEvents(store));
    state.set({ retentionDays: settings.retentionDays });
    refresh();
  }

  function spanOf(span: SummarySpan, now: number): SummarySpan {
    return typeof span === "string"
      ? span
      : clampRange(span, dayIndex(now, clock.tzOffsetMin(now)));
  }

  return {
    state,
    recovery,
    async start() {
      const over = await openStored();
      if (!over) return;
      const offer = await offerAtOpen(over);
      if (offer) recovery.set({ offer });
      else await begin(over);
    },
    async answerRecovery(restore, choice = {}) {
      const offer = recovery.get().offer;
      if (offer && data) await settleRecovery(data, offer, restore, choice);
    },
    rankNow() {
      if (!history) return { cards: [], empty: "no-data", considered: 0, suppressed: 0 };
      const store = history;
      // At the largest capacity: each mode shows a prefix of the same ranking.
      return memo(`rank:${state.get().account}`, (now) => {
        const view = forCards(viewAt(store, now), state.get().account);
        return rank(
          { sessions: view.sessions, daily: view.daily, open: view.open, now },
          {
            tzOffsetMin: clock.tzOffsetMin(now),
            ...options.ranker,
            showCurrent: settings.showCurrentSession,
            hidden: settings.hiddenGames,
          },
        );
      });
    },
    current() {
      if (!history) return null;
      const store = history;
      return memo("current", (now) => currentSession(viewAt(store, now).open));
    },
    today() {
      const now = clock.now();
      return dayIndex(now, clock.tzOffsetMin(now));
    },
    summary(span, scope = "device") {
      const at = clock.now();
      if (!history) return emptySummary(spanOf(span, at), at, clock.tzOffsetMin(at));
      const store = history;
      return memo(`summary:${scopeKey(scope)}:${spanKey(span)}`, (now) => {
        const view = scoped(viewAt(store, now), scope);
        const period = spanOf(span, now);
        return summarize({ ...view, now, tzOffsetMin: clock.tzOffsetMin(now), period });
      });
    },
    detail(appId, span, scope = "device") {
      const store = history;
      return memo(`detail:${appId}:${scopeKey(scope)}:${spanKey(span)}`, (now) => {
        const tzOffsetMin = clock.tzOffsetMin(now);
        const period = spanOf(span, now);
        if (!store)
          return gameDetail(
            { sessions: [], open: [], now, tzOffsetMin, period, device: "" },
            appId,
          );
        const view = scoped(viewAt(store, now), scope);
        return gameDetail({ ...view, now, tzOffsetMin, period }, appId);
      });
    },
    accounts() {
      const store = history;
      if (!store) return [];
      return memo("accounts", (now) => accountsOf(viewAt(store, now)));
    },
    async chooseScope(scope) {
      state.set({ scope });
      await history?.setScope(scopeText(scope));
    },
    historyView() {
      if (!history) return null;
      const now = clock.now();
      return { now, view: viewAt(history, now) };
    },
    async correct(sessionId, activeMs) {
      if (!history) return false;
      await pending;
      const accepted = await history.correct(
        sessionId,
        activeMs,
        clock.now(),
        builderOptions(settings),
      );
      if (accepted) refresh();
      return accepted;
    },
    async uncorrect(sessionId) {
      const store = history;
      if (!store) return false;
      await pending;
      const taken = await store.uncorrect(sessionId);
      if (taken) refresh();
      return taken;
    },
    async revise(change, choice) {
      const store = history;
      if (!store) return { ok: false, reason: "unknown" };
      return serialized(() => applyChange(store, change, choice));
    },
    previewRevision(change) {
      return history?.previewRevision(change, ...asOfNow()) ?? null;
    },
    async removeForGood(ids, choice) {
      const store = history;
      return store ? serialized(() => removeNow(store, ids, choice)) : false;
    },
    async setGameState(appId, to, account) {
      const [store, of] = [history, whose(account)];
      if (!store) return false;
      return serialized(() => noted(store, store.setGameState(appId, to, of, clock.now())));
    },
    async setNote(of, text) {
      const store = history;
      if (!store) return false;
      const subject = "session" in of ? of : { appId: of.appId, account: whose(of.account) };
      return serialized(() => noted(store, store.setNote(subject, text, ...asOfNow())));
    },
    exportFile() {
      if (!history) return null;
      const now = clock.now();
      return {
        name: `quicklayer-history-${localDate(now, clock.tzOffsetMin(now))}.json`,
        text: exported(viewAt(history, now), now),
      };
    },
    exportCsv(table) {
      if (!history) return null;
      const now = clock.now();
      const tzOffsetMin = clock.tzOffsetMin(now);
      return {
        name: `quicklayer-${table}-${localDate(now, tzOffsetMin)}.csv`,
        text: exportCsv({ view: viewAt(history, now), now, tzOffsetMin }, table),
      };
    },
    handed({ open = false } = {}) {
      if (!history) return null;
      const now = clock.now();
      const view = viewAt(history, now);
      return {
        text: exported(open ? endingNow(view) : view, now),
        ...(view.notes && { notes: view.notes.records }),
        account: signedIn(),
        deletedAt: state.get().deletedAt,
        device: view.device,
      };
    },
    async join(from) {
      const [store, file] = [history, readHanded(from)];
      return !store || !file || serialized(() => joinNow(store, from, file));
    },
    async importText(text, choice) {
      const file = readText(text);
      const store = history;
      if (typeof file === "string") return file;
      return store ? importFile(store, file, choice) : "unreadable";
    },
    previewText(text) {
      const file = readText(text);
      if (typeof file === "string") return file;
      return history?.previewFile(file, ...asOfNow()) ?? "unreadable";
    },
    previewPlan(plan) {
      return history?.previewPlan(plan, ...asOfNow()) ?? null;
    },
    async importPlan(plan, choice) {
      const store = history;
      if (!store) return "unreadable";
      return serialized(() => applyPlan(store, plan, choice));
    },
    async backupFile() {
      const [store, over] = [history, data];
      if (!store || !over) return null;
      await pending;
      await store.flush();
      const now = clock.now();
      return backupFile(over, localDate(now, clock.tzOffsetMin(now)));
    },
    async previewImport(text) {
      const contents = await readBackup(text);
      if (typeof contents === "string") return contents;
      const now = clock.now();
      const file = await historyIn(contents, now);
      const found = file ? history?.previewFile(file, ...asOfNow()) : undefined;
      const counts = { doubtful: inDoubt(found), ...goingIn(found) };
      return previewOf(contents, file, counts, places.settings !== undefined);
    },
    async restoreBackup(text, choice = {}) {
      const contents = await readBackup(text);
      const store = history;
      if (typeof contents === "string") return contents;
      if (!store) return "unreadable";
      return serialized(async () =>
        (await guard(store, "pre-import", choice))
          ? restoreFrom(store, contents, choice.settings === true)
          : "no-restore-point",
      );
    },
    async restorePoints() {
      return places.restorePoints && data ? listPoints(data) : null;
    },
    async makeRestorePoint() {
      const [store, over] = [history, data];
      if (!places.restorePoints || !store || !over) return false;
      await store.flush();
      return takePoint(over, "manual");
    },
    async removeRestorePoint(id) {
      const over = data;
      if (!places.restorePoints || !over) return false;
      // A change under way keeps the point it took until it ends.
      return serialized(() => removePoint(over, id));
    },
    async useRestorePoint(id, choice = {}) {
      const [store, over] = [history, data];
      if (!places.restorePoints || !store || !over) return "unreadable";
      return serialized(async () => {
        await store.flush();
        const outcome = await restoreFirst(over, [id], choice.withoutRestorePoint);
        if (outcome === "restored") await reopen(over);
        return outcome;
      });
    },
    async settingsInRestorePoints() {
      const over = data;
      if (!places.restorePoints || !over) return null;
      return serialized(() =>
        settingsInPoints(over, () => {
          const values = pointSettings;
          pointSettings = undefined;
          return values;
        }),
      );
    },
    async setPaused(paused, at = clock.now()) {
      const store = history;
      if (!store) return;
      chosen = paused;
      await serialized(() => settlePause(store, paused, at));
      await pending;
      refresh();
      arm();
    },
    async purge(choice) {
      const store = history;
      if (!store) return false;
      await pending;
      if (!(await guard(store, "pre-reset", choice))) return false;
      const at = Math.min(choice?.at ?? clock.now(), clock.now());
      await store.purge(at, builderOptions(settings));
      await markDeleted(at);
      state.set({ accountNames: {} });
      // The history is gone by now: names left behind are no failure of the deletion.
      await options.kv.remove(NAMES_KEY).catch((error) => report("account", error));
      measure(store);
      refresh();
      arm();
      return true;
    },
    updateSettings: applySettings,
    async dispose() {
      if (disposed) return;
      stopCapture();
      disposed = true;
      reads.stop();
      arm();
      // Started before anything awaits: the teardown that calls this ends the edition's storage.
      const stopped = history
        ?.closeRun(clock.now(), clock.mono())
        .catch((e) => report("dispose", e));
      await pending;
      await stopped;
      await history?.flush();
      state.clear();
    },
  };
}

// What the engine needs from outside. Sources never touch storage or UI.

/**
 * Receives one signal. `at` (wall clock, ms) lets a source report when something
 * happened if it learned it late; the engine clamps it to now.
 */
export type CaptureSink = (signal: CaptureSignal, at?: number) => void;

/** What a started source gives back. */
export interface CaptureHandle {
  /** Stops listening. Safe to call twice. */
  stop(): void;
}

/** Where an edition's signals come from. */
export interface CaptureSource {
  /** Stable id for logs and diagnostics, e.g. `synthetic:week-of-play`. */
  readonly id: string;
  /** Starts listening. Returns null when the signals it needs are not available here. */
  start(sink: CaptureSink): CaptureHandle | null;
}

/**
 * A reading of the device's input devices.
 * @since 0.3.0
 */
export interface InputSource {
  /** Calls the listener with the state now, then with each change and when it happened, in ms
   *  since the epoch; returns the unsubscribe. */
  follow(listener: (state: InputState, at?: number) => void): () => void;
}

/** The signed-in account as the engine reads it. */
export interface AccountSource {
  /** The signed-in account's id, or null. */
  current(): string | null;
  /** The signed-in account's name, where the platform tells it; kept on this device only. */
  name?(): string | null;
  /** Calls the listener when the account changes; returns the unsubscribe. */
  onChange(listener: (id: string | null) => void): () => void;
}

/** The battery as the engine reads it: `charging`, `discharging`, or `external` on external power
 *  without charging; no level on a device without a battery. */
export interface BatterySource {
  /** The battery now, or null when it cannot be read. */
  current(): { readonly state: string; readonly level?: number } | null;
}

/** What an import added, or why it read nothing. */
export type ImportOutcome =
  MergeReport | "unreadable" | CsvLimit | "read-only" | "no-restore-point";

/** The clocks the engine stamps events with and the calendar offset it folds days by. */
export interface Clock {
  /** Wall time in ms since the epoch; it can jump when the clock is set. */
  now(): number;
  /** Monotonic time in ms; only differences mean anything. */
  mono(): number;
  /** The user's time zone offset at `at`, in minutes, with the client's meaning (minutes to add to local time to get UTC). */
  tzOffsetMin(at: number): number;
  /** The user's IANA time zone, when the runtime knows it. */
  timeZone?(): string | undefined;
}

/** Timer port for the few timers the engine owns (the checkpoint), so tests can count wakeups. */
export interface Scheduler {
  /** Runs `fn` once after `ms`; returns the handle for `clearTimeout`. */
  setTimeout(fn: () => void, ms: number): unknown;
  /** Cancels a timer by its handle. */
  clearTimeout(handle: unknown): void;
}
