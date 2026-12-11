import { exportHistory } from "../history/export";
import { type ExportFile, readExport } from "../history/import";
import { HistoryStore, type KeyValue, type MergeReport } from "../history/store";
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
import { DEFAULT_ENGINE_SETTINGS, type EngineSettings } from "./settings";

// Event-driven: work happens when a signal arrives. The only timer is the checkpoint, armed only
// while a game runs, and the battery is read only beside a signal.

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
}

export const MIN_CHECKPOINT_MS = MINUTE;
export const DEFAULT_CHECKPOINT_MS = 5 * MINUTE;

export interface Engine {
  readonly state: Store<EngineState>;
  start(): Promise<void>;
  /** Ranks the history as of now. Synchronous and cheap: call it when the cards render. */
  rankNow(): RankResult;
  /** The session running now, or null; synchronous, cached like the ranking. */
  current(): CurrentSession | null;
  /** The local calendar day of now (`dayIndex`). */
  today(): number;
  summary(span: SummarySpan): PeriodSummary;
  /** One game's sessions and folded days in a period or range. */
  detail(appId: number, span: SummarySpan): GameDetail;
  /** Sets a closed session's active time; false when refused. */
  correct(sessionId: string, activeMs: number): Promise<boolean>;
  /** The history as a file to save, or null before the history opens. */
  exportFile(): { readonly name: string; readonly text: string } | null;
  /** Merges an export's text into the history. */
  importText(text: string): Promise<ImportOutcome>;
  setPaused(paused: boolean): Promise<void>;
  purge(): Promise<void>;
  updateSettings(settings: Partial<EngineSettings>): void;
  /** Stops capture, clears the timer, ends the run cleanly. Safe to call twice. */
  dispose(): Promise<void>;
}

function builderOptions(settings: EngineSettings): Partial<BuilderOptions> {
  return { minSessionMs: Math.max(1, settings.minSessionMinutes) * MINUTE };
}

function retention(settings: EngineSettings): Partial<RetentionPolicy> {
  return { retentionDays: Math.max(1, settings.retentionDays) };
}

const HISTORY_DAYS = DEFAULT_RETENTION.aggregateDays;

/** The signals a battery sample follows; an app stop gets its sample first, while it still runs. */
const SAMPLED: ReadonlySet<string> = new Set(["app.start", "checkpoint", "resume"]);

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

export function createEngine(options: EngineOptions): Engine {
  const { clock, scheduler } = options;
  const checkpointMs = Math.max(MIN_CHECKPOINT_MS, options.checkpointMs ?? DEFAULT_CHECKPOINT_MS);
  const report = options.onError ?? (() => undefined);
  let settings: EngineSettings = { ...DEFAULT_ENGINE_SETTINGS, ...options.settings };
  let history: HistoryStore | null = null;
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
    const charging = reading.state === "charging";
    await store.append({ kind: "battery", level: reading.level, charging }, at, mono);
  }

  async function appendSampled(
    store: HistoryStore,
    signal: CaptureSignal,
    at: number,
    mono: number,
  ): Promise<void> {
    const stopping = signal.kind === "app.stop" && state.get().gameRunning;
    if (stopping) await sampleBattery(store, at, mono);
    const stored = await store.append(signal, at, mono);
    if (sampledAfter(stored)) await sampleBattery(store, at, mono);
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

  function record(signal: CaptureSignal, at?: number): Promise<unknown> {
    pending = pending.then(() => recordNow(signal, at)).catch((error) => report("capture", error));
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
  async function prepare(opened: HistoryStore): Promise<void> {
    history = opened;
    runFloor = opened.lastAt ?? runFloor;
    await opened.startRun();
    await compactNow(opened);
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

  function spanOf(span: SummarySpan, now: number): SummarySpan {
    return typeof span === "string"
      ? span
      : clampRange(span, dayIndex(now, clock.tzOffsetMin(now)));
  }

  return {
    state,
    async start() {
      const opened = await HistoryStore.open(options.kv, {
        policy: retention(settings),
        migrations: options.migrations,
      });
      if (disposed) return;
      await prepare(opened);
      if (disposed) return;
      state.set({ ready: true });
      startCapture();
      await pending;
      refresh();
      arm();
    },
    rankNow() {
      if (!history) return { cards: [], empty: "no-data", considered: 0, suppressed: 0 };
      const store = history;
      // At the largest capacity: each mode shows a prefix of the same ranking.
      return memo("rank", (now) => {
        const view = viewAt(store, now);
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
    summary(span) {
      const at = clock.now();
      if (!history) return emptySummary(spanOf(span, at), at, clock.tzOffsetMin(at));
      const store = history;
      return memo(`summary:${spanKey(span)}`, (now) => {
        const view = viewAt(store, now);
        const period = spanOf(span, now);
        return summarize({ ...view, now, tzOffsetMin: clock.tzOffsetMin(now), period });
      });
    },
    detail(appId, span) {
      const store = history;
      return memo(`detail:${appId}:${spanKey(span)}`, (now) => {
        const tzOffsetMin = clock.tzOffsetMin(now);
        const period = spanOf(span, now);
        if (!store)
          return gameDetail(
            { sessions: [], open: [], now, tzOffsetMin, period, device: "" },
            appId,
          );
        const view = viewAt(store, now);
        return gameDetail({ ...view, now, tzOffsetMin, period }, appId);
      });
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
      const day = new Date(now - tzOffsetMin * MINUTE).toISOString().slice(0, 10);
      const view = viewAt(history, now);
      return {
        name: `quicklayer-history-${day}.json`,
        text: exportHistory({ view, now, tzOffsetMin, timeZone: clock.timeZone?.() }),
      };
    },
    async importText(text) {
      const file = readExport(text);
      if (!file || !history) return "unreadable";
      await pending;
      return mergeFile(history, file);
    },
    async setPaused(paused) {
      if (!history) return;
      await pending;
      if (paused) await pauseCapture(history);
      else await resumeCapture(history);
      refresh();
      arm();
    },
    async purge() {
      if (!history) return;
      await pending;
      await history.purge();
      refresh();
      arm();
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

/** The battery as the engine reads it: no level on a device without a battery. */
export interface BatterySource {
  current(): { readonly state: string; readonly level?: number } | null;
}

/** What an import added, or why it read nothing. */
export type ImportOutcome = MergeReport | "unreadable" | "read-only";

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
