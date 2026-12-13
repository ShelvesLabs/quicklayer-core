import type { Clock as DataClock, Data } from "@shelveslabs/data";
import {
  type BackupContents,
  type BackupFile,
  type BackupRefusal,
  backupFile,
  backupHistory,
  readBackup,
} from "../history/backup";
import { exportHistory } from "../history/export";
import { type ExportFile, readExport } from "../history/import";
import { type HistoryView, HistoryStore, type MergeReport } from "../history/store";
import { type DataPlaces, type KeyValue, openHistoryData } from "../history/storage";
import {
  DEFAULT_RETENTION,
  type Migrations,
  type RetentionPolicy,
  type StoreStatus,
} from "../history/records";
import { rank, type RankerOptions, type RankResult } from "../ranking/ranker";
import type { BuilderOptions } from "../sessions/sessions";
import { type CaptureSignal, isHexId, type RawEvent } from "../sessions/events";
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
  takePoint,
} from "./points";
import { DEFAULT_ENGINE_SETTINGS, type EngineSettings } from "./settings";

// Event-driven: work happens when a signal arrives. The only timer is the checkpoint, armed only
// while a game runs, and the battery is read only beside a signal. Idle and focus changes stay in
// memory until the next checkpoint, start, stop or other signal writes the log.

/** `persistent`: kept across restarts; `memory`: until the edition restarts. */
export type StorageKind = "persistent" | "memory";
export type CaptureState = "starting" | "running" | "paused" | "unavailable";

export interface EngineState {
  readonly ready: boolean;
  readonly capture: CaptureState;
  readonly sourceId: string | null;
  readonly storage: StorageKind;
  readonly storeStatus: StoreStatus;
  readonly paused: boolean;
  readonly sessions30: number;
  readonly gameRunning: boolean;
  readonly retentionDays: number;
  /** How far back daily totals go, in days. */
  readonly historyDays: number;
  /** The signed-in account last recorded, or null. */
  readonly account: string | null;
  /** The last signal could not be stored; cleared when one is. */
  readonly saveFailed: boolean;
  readonly revision: number;
}

export interface EngineOptions {
  readonly kv: KeyValue;
  readonly storage: StorageKind;
  readonly source: CaptureSource | null;
  /** The signed-in account, where the platform tells it. */
  readonly account?: AccountSource;
  /** The battery, where the platform reads it. */
  readonly battery?: BatterySource;
  readonly clock: Clock;
  readonly scheduler: Scheduler;
  readonly settings?: Partial<EngineSettings>;
  readonly checkpointMs?: number;
  readonly ranker?: Partial<RankerOptions>;
  readonly migrations?: Migrations;
  /** Runs before the live capture starts (a preview seeds a scenario here). */
  readonly beforeCapture?: (history: HistoryStore, now: number) => Promise<void>;
  readonly onError?: (where: string, error: unknown) => void;
  /** Where restore points are kept and the settings a full backup carries; each optional. */
  readonly data?: Omit<DataPlaces, "clock">;
}

/** A restore point offered before a history that does not read is started over. */
export interface RecoveryState {
  readonly offer: RestorePoint | null;
  /** The offer was taken, but no restore point of the history as it is could be saved first. */
  readonly noRestorePoint?: boolean;
}

/** What a backup would bring back: its own counts, and whether it can set the settings. */
export interface BackupPreview {
  readonly createdAt: number;
  readonly sessions: number;
  readonly daily: number;
  readonly settings: boolean;
}

/** Lets a change go on when no restore point could be saved, once the user has confirmed it. */
export interface ChangeOptions {
  readonly withoutRestorePoint?: boolean;
}

/** What restoring a backup did, or why it changed nothing. */
export type RestoreOutcome =
  | (MergeReport & { readonly settings: boolean })
  | BackupRefusal
  | "read-only"
  | "no-restore-point";

export const MIN_CHECKPOINT_MS = MINUTE;
export const DEFAULT_CHECKPOINT_MS = 5 * MINUTE;

/** Whose play a summary or a detail counts: the account signed in now, or every account on the
 *  device. */
export type AccountScope = "signed-in" | "device";

export interface Engine {
  readonly state: Store<EngineState>;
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
  /** The history as of now, with the time it was read; null before it opens. */
  historyView(): { readonly now: number; readonly view: HistoryView } | null;
  /** Sets a closed session's active time; false when refused. */
  correct(sessionId: string, activeMs: number): Promise<boolean>;
  /** The history as a file to save, or null before the history opens. */
  exportFile(): { readonly name: string; readonly text: string } | null;
  /** Merges an export's text into the history. */
  importText(text: string, options?: ChangeOptions): Promise<ImportOutcome>;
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
  makeRestorePoint(): Promise<boolean>;
  removeRestorePoint(id: string): Promise<boolean>;
  /** Brings the history back to a restore point, after saving one of the history as it is. */
  useRestorePoint(id: string, options?: ChangeOptions): Promise<PointOutcome>;
  /** The restore point offered at start when the history does not read. */
  readonly recovery: Store<RecoveryState>;
  /** Restores the offered point, or starts the history over; then the engine starts. When no
   *  restore point of the history as it is can be saved first, the offer stays, marked. */
  answerRecovery(restore: boolean, options?: ChangeOptions): Promise<void>;
  setPaused(paused: boolean): Promise<void>;
  /** Deletes the history; false when no restore point could be taken first. */
  purge(options?: ChangeOptions): Promise<boolean>;
  updateSettings(settings: Partial<EngineSettings>): void;
  /** Stops capture, clears the timer, ends the run cleanly. Safe to call twice. */
  dispose(): Promise<void>;
}

/** How long idle time still counts as play: a menu, a scene or a game followed without touching
 *  the controls is play too. */
const IDLE_COUNTED_MS = 10 * MINUTE;

function builderOptions(settings: EngineSettings): Partial<BuilderOptions> {
  return {
    minSessionMs: Math.max(1, settings.minSessionMinutes) * MINUTE,
    idleCountedMs: IDLE_COUNTED_MS,
  };
}

function retention(settings: EngineSettings): Partial<RetentionPolicy> {
  return { retentionDays: Math.max(1, settings.retentionDays) };
}

const HISTORY_DAYS = DEFAULT_RETENTION.aggregateDays;

/** The battery states on external power, charging or not: their samples count as charging. */
const ON_POWER: ReadonlySet<string> = new Set(["charging", "external"]);

/** The signals a battery sample follows; an app stop gets its sample first, while it still runs. */
const SAMPLED: ReadonlySet<string> = new Set(["app.start", "checkpoint", "resume"]);

/** The signals that only change how the time between events counts: they are written with the
 *  next event that is not one of them, so going idle and back rewrites nothing. */
const HELD: ReadonlySet<string> = new Set(["idle", "focus"]);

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

function previewOf(
  contents: BackupContents,
  file: ExportFile | null,
  canSet: boolean,
): BackupPreview {
  return {
    createdAt: contents.createdAt,
    sessions: file?.sessions.length ?? 0,
    daily: file?.daily.length ?? 0,
    settings: canSet && contents.settings !== undefined,
  };
}

export function createEngine(options: EngineOptions): Engine {
  const { clock, scheduler } = options;
  const checkpointMs = Math.max(MIN_CHECKPOINT_MS, options.checkpointMs ?? DEFAULT_CHECKPOINT_MS);
  const report = options.onError ?? (() => undefined);
  let settings: EngineSettings = { ...DEFAULT_ENGINE_SETTINGS, ...options.settings };
  let history: HistoryStore | null = null;
  let data: Data | null = null;
  const places = options.data ?? {};
  const recovery = createStore<RecoveryState>({ offer: null });
  let handle: CaptureHandle | null = null;
  let offAccount: (() => void) | null = null;
  // The newest event of the runs before this one. A restarted edition learns of the running game
  // dated by its first start, often inside the previous run; read at that date, the run's next
  // step would count that stretch a second time.
  let runFloor = Number.NEGATIVE_INFINITY;
  let timer: unknown = null;
  let disposed = false;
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
    sessions30: 0,
    gameRunning: false,
    retentionDays: settings.retentionDays,
    historyDays: HISTORY_DAYS,
    account: null,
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
    scope === "device" ? scope : `${scope}:${state.get().account}`;

  const scoped = (view: HistoryView, scope: AccountScope) =>
    scope === "device" ? view : ofAccount(view, state.get().account);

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

  function compactNow(store: HistoryStore): Promise<unknown> {
    const now = clock.now();
    return store.compact(now, builderOptions(settings), clock.tzOffsetMin(now));
  }

  async function sampleBattery(store: HistoryStore, at: number, mono: number): Promise<void> {
    if (disposed) return;
    const reading = options.battery?.current();
    if (reading?.level === undefined) return;
    const charging = ON_POWER.has(reading.state);
    await store.append({ kind: "battery", level: reading.level, charging }, at, mono, true);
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
    await appendSampled(store, signal, when, clock.mono() - (now - when));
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

  function followAccount(account: AccountSource): void {
    const recordAccount = (id: string | null) => {
      const known = isHexId(id) ? id : null;
      state.set({ account: known });
      void record({ kind: "account", id: known });
    };
    recordAccount(account.current());
    offAccount = account.onChange(recordAccount);
  }

  function noCapture(): void {
    state.set({ capture: history?.paused ? "paused" : "unavailable" });
  }

  function startCapture(): void {
    const source = options.source;
    if (!source || !history || history.paused) noCapture();
    else listen(source);
  }

  function listen(source: CaptureSource): void {
    handle = source.start((signal, at) => void record(signal, at));
    // After the source's replay of the running apps, so their dated starts keep their own time.
    if (options.account) followAccount(options.account);
    state.set({ capture: handle ? "running" : "unavailable" });
  }

  function stopCapture(): void {
    offAccount?.();
    offAccount = null;
    handle?.stop();
    handle = null;
    arm();
  }

  /** The history's own run starts, after a preview's seeding, before the live capture. */
  async function adopt(opened: HistoryStore): Promise<void> {
    history = opened;
    runFloor = opened.lastAt ?? runFloor;
    await opened.startRun();
    await compactNow(opened);
  }

  async function prepare(opened: HistoryStore): Promise<void> {
    await adopt(opened);
    if (options.beforeCapture) await options.beforeCapture(opened, clock.now());
  }

  async function mergeFile(store: HistoryStore, file: ExportFile): Promise<ImportOutcome> {
    const now = clock.now();
    const merged = await store.merge(file, now, builderOptions(settings), clock.tzOffsetMin(now));
    if (!merged) return "read-only";
    if (merged.sessions + merged.daily > 0) refresh();
    return merged;
  }

  async function pauseCapture(store: HistoryStore): Promise<void> {
    await store.append({ kind: "run.stop" }, clock.now(), clock.mono());
    stopCapture();
    await store.setPaused(true);
    state.set({ capture: "paused" });
  }

  async function resumeCapture(store: HistoryStore): Promise<void> {
    await store.setPaused(false);
    runFloor = store.lastAt ?? runFloor;
    await store.startRun();
    startCapture();
    await pending;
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
    state.set({ ready: true });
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
    kind: "pre-import" | "pre-reset",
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

  async function restoreFrom(
    store: HistoryStore,
    contents: BackupContents,
    withSettings: boolean,
  ): Promise<RestoreOutcome> {
    const now = clock.now();
    const file = await backupHistory(contents, now, clock.tzOffsetMin(now));
    if (!file) return "unreadable";
    const merged = await mergeFile(store, file);
    if (typeof merged === "string") return merged;
    return { ...merged, settings: await restoreSettings(contents, withSettings) };
  }

  /** The backup's settings in place of the edition's, where both exist. */
  async function restoreSettings(contents: BackupContents, asked: boolean): Promise<boolean> {
    if (!asked || !contents.settings || !places.settings) return false;
    await places.settings.set(contents.settings);
    return true;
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
      const over = await openHistoryData(options.kv, { ...places, clock: dataClock(clock) });
      data = over;
      if (disposed) return;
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
    exportFile() {
      if (!history) return null;
      const now = clock.now();
      const tzOffsetMin = clock.tzOffsetMin(now);
      const view = viewAt(history, now);
      return {
        name: `quicklayer-history-${localDate(now, tzOffsetMin)}.json`,
        text: exportHistory({ view, now, tzOffsetMin, timeZone: clock.timeZone?.() }),
      };
    },
    async importText(text, choice) {
      const file = readExport(text);
      const store = history;
      if (!file || !store) return "unreadable";
      await pending;
      if (!(await guard(store, "pre-import", choice))) return "no-restore-point";
      return mergeFile(store, file);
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
      const file = await backupHistory(contents, now, clock.tzOffsetMin(now));
      return previewOf(contents, file, places.settings !== undefined);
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
      return places.restorePoints && data ? removePoint(data, id) : false;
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
    async setPaused(paused) {
      if (!history) return;
      await pending;
      if (paused) await pauseCapture(history);
      else await resumeCapture(history);
      refresh();
      arm();
    },
    async purge(choice) {
      const store = history;
      if (!store) return false;
      await pending;
      if (!(await guard(store, "pre-reset", choice))) return false;
      await store.purge();
      refresh();
      arm();
      return true;
    },
    updateSettings(next) {
      settings = { ...settings, ...next };
      cache.clear();
      history?.setPolicy(retention(settings));
      state.set({ retentionDays: settings.retentionDays });
      refresh();
    },
    async dispose() {
      if (disposed) return;
      stopCapture();
      disposed = true;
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

export interface CaptureHandle {
  stop(): void;
}

export interface CaptureSource {
  /** Stable id for logs and diagnostics, e.g. `synthetic:week-of-play`. */
  readonly id: string;
  /** Starts listening. Returns null when the signals it needs are not available here. */
  start(sink: CaptureSink): CaptureHandle | null;
}

/** The signed-in account as the engine reads it. */
export interface AccountSource {
  current(): string | null;
  onChange(listener: (id: string | null) => void): () => void;
}

/** The battery as the engine reads it: `charging`, `discharging`, or `external` on external power
 *  without charging; no level on a device without a battery. */
export interface BatterySource {
  current(): { readonly state: string; readonly level?: number } | null;
}

/** What an import added, or why it read nothing. */
export type ImportOutcome = MergeReport | "unreadable" | "read-only" | "no-restore-point";

/** The clocks the engine stamps events with and the calendar offset it folds days by. */
export interface Clock {
  now(): number;
  mono(): number;
  /** The user's time zone offset at `at`, in minutes, with the client's meaning (minutes to add to local time to get UTC). */
  tzOffsetMin(at: number): number;
  /** The user's IANA time zone, when the runtime knows it. */
  timeZone?(): string | undefined;
}

/** Timer port for the few timers the engine owns (the checkpoint), so tests can count wakeups. */
export interface Scheduler {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
