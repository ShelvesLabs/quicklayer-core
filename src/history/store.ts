import { type Data, DataError, type Outcome, type Transaction } from "@shelveslabs/data";
import {
  buildSessions,
  type BuildReport,
  type BuilderOptions,
  type BuildResult,
  longestTimeOf,
  type Session,
} from "../sessions/sessions";
import { isRawEvent, type CaptureSignal, type RawEvent } from "../sessions/events";
import { DEFAULT_BUILDER_OPTIONS } from "../sessions/sessions";
import { DAY, MINUTE } from "../shared/time";
import { type EarlierTime, isEarlierTime, newerTotals, newestTotals, totalsOf } from "./earlier";
import { exportId, isMarked, sessionMark } from "./ids";
import type { ExportFile } from "./import";
import {
  type Change,
  lastGiven,
  type Matched,
  type MatchScope,
  matchFile,
  matchPlan,
} from "./match";
import {
  countNotes,
  fitsShare,
  type GameState,
  heldNotes,
  isNoteRecord,
  newerNotes,
  newestNotes,
  type NoteChange,
  type NoteRecord,
  type NoteSubject,
  type NotesView,
  noteChange,
  notesView,
  readNotes,
  recordOf,
  saysAlready,
} from "./notes";
import { type ImportPlan, type PlanRefusal, type ReadPlan, readPlan } from "./plan";
import { type ImportPreview, malformedIn, previewOf, restOfFile, statesIn } from "./preview";
import {
  type FoldScope,
  fitQuota,
  foldOldest,
  observedIn,
  type Retained,
  rawToKeep,
  unexpired,
  readSessions,
  without,
  withoutReadings,
  withoutSpare,
} from "./retention";
import {
  type Ground,
  mayGoOn,
  propose,
  removable,
  type RevisionOutcome,
  type RevisionPreview,
} from "./propose";
import { withoutGone, withoutMasked } from "./gone";
import { isPurgedSince, lastEnd } from "./leftover";
import {
  type Beside,
  NO_REVISIONS,
  readStored,
  type Revisions,
  storedRevisions,
} from "./revision-records";
import {
  joinRevisions,
  livingRevisions,
  madeFrom,
  madeSessions,
  type Revision,
  type SessionChange,
  type Unit,
} from "./revisions";
import { notesReassigned, reassigned, revisionsReassigned } from "./reassign";
import { closedOver, fromOn, type Moment, roomFor, standingAt, tellsOf } from "./standing";
import {
  type GivenPlace,
  type HandedFile,
  leavingOut,
  notesFit,
  notesMoved,
  takenIn,
  withoutOverlap,
  withoutTwice,
} from "./twice";
import {
  dailyKey,
  DEFAULT_RETENTION,
  isCorrection,
  isObject,
  isSession,
  KEYS,
  mergeSessions,
  migrate,
  MIGRATIONS,
  newDeviceId,
  readMeta,
  readPrefs,
  SCHEMA_VERSION,
  withNumericAppId,
  isDailyAggregate,
  type Correction,
  type Meta,
  type Migrations,
  type Prefs,
  type RetentionPolicy,
  type StoreStatus,
  type DailyAggregate,
} from "./records";
import {
  datasetOf,
  EARLIER_KEY,
  type HistoryKey,
  type KeyValue,
  NOTES_KEY,
  openHistoryData,
  REVISIONS_KEY,
} from "./storage";

// Bounded local history: raw events kept only as long as recovery needs them, finished sessions
// compacted into records and dropped after the retention.

/** Options for opening the history. */
export interface OpenOptions {
  /** Overrides of `DEFAULT_RETENTION`. */
  readonly policy?: Partial<RetentionPolicy>;
  /** Steps added to (or replacing) the built-in ones. */
  readonly migrations?: Migrations;
  /** Makes this device's id at the first open; for tests. */
  readonly newDeviceId?: () => string;
  /** The data library's handle over the same store, when the caller already holds one. */
  readonly data?: Data;
}

/** What one compaction did, with what rebuilding the sessions found. */
export interface CompactReport extends BuildReport {
  /** Sessions finished and stored. */
  readonly finalized: number;
  /** Sessions past the retention. */
  readonly expired: number;
  /** Raw events dropped. */
  readonly rawDropped: number;
  /** Sessions folded into daily totals. */
  readonly folded: number;
  /** Daily totals deleted to fit the quota. */
  readonly quotaDeleted: number;
  /**
   * Revisions dropped because their sessions are no longer in the history: a version that does
   * not know them folded those as observed. Absent for none.
   * @since 0.3.0
   */
  readonly orphaned?: number;
  /** The history's size after, in bytes. */
  readonly bytes: number;
}

/** What an import or a restore added. */
export interface MergeReport {
  /** Sessions added. */
  readonly sessions: number;
  /** Daily totals added. */
  readonly daily: number;
  /** Entries skipped. */
  readonly malformed: number;
  /**
   * Entries that stayed or went out in doubt; absent for none. They may be play the history has
   * from another source, where play recorded by QuickLayer always stays, or be in a folded day
   * that another took the place of, with more sessions but not all of the same hours.
   * @since 0.3.0
   */
  readonly doubtful?: number;
  /**
   * Changes of the user's it brought: corrections and revisions the history lacked. Absent for
   * none.
   * @since 0.3.0
   */
  readonly revised?: number;
  /**
   * Sessions here that went out for good: the file said they were deleted elsewhere. Absent for
   * none.
   * @since 0.3.0
   */
  readonly removed?: number;
  /**
   * Totals with no date it added or renewed; absent for none.
   * @since 0.3.0
   */
  readonly earlier?: number;
  /**
   * States of games it brought: given, changed or cleared later than here. Absent for none.
   * @since 0.3.0
   */
  readonly states?: number;
  /**
   * Notes of games and of sessions it brought, which only a backup carries. Absent for none.
   * @since 0.3.0
   */
  readonly notes?: number;
}

/** What bringing another edition's file did. */
export interface JoinReport {
  /** Whether anything changed. */
  readonly isNew: boolean;
  /** False when a part has to be brought again later. */
  readonly isWhole: boolean;
}

interface SettledTwice {
  readonly left: ExportFile;
  readonly giving: readonly GivenPlace[];
  /** False when a session that is to give its place may still go on. */
  readonly isFree: boolean;
}

/** The history as it reads now. */
export interface HistoryView {
  /** Finished sessions (compacted and rebuilt), oldest first, no duplicates. */
  readonly sessions: Session[];
  /** Sessions still running. */
  readonly open: Session[];
  /** Daily totals of what was folded. */
  readonly daily: DailyAggregate[];
  /** What building the sessions found. */
  readonly report: BuildReport;
  /** This device's id. */
  readonly device: string;
  readonly otherEditions?: readonly string[];
  /**
   * What the user did to the sessions; absent while nothing was. `sessions` and `daily` already
   * count it.
   * @since 0.3.0
   */
  readonly revised?: RevisedView;
  /**
   * Totals other sources gave with no date, the newest of each source, account and game; absent
   * for none. Nothing else counts them.
   * @since 0.3.0
   */
  readonly earlier?: readonly EarlierTime[];
  /**
   * The states the user gave to games and the notes written on games and sessions; absent while
   * none was given.
   * @since 0.3.0
   */
  readonly notes?: NotesView;
}

/**
 * What the user did to the sessions, for a view to show and take back.
 * @since 0.3.0
 */
export interface RevisedView {
  /** Every revision kept, the ones taken back included, in the order they were made. */
  readonly revisions: readonly Revision[];
  /** The sessions the user took out, as they would read. */
  readonly excluded: readonly Session[];
  /** The sessions as observed, with only their time corrected. */
  readonly observed: readonly Session[];
  /**
   * Marks, under `<device>/`, of sessions that are not to come back from a file: each knows its
   * session again and says nothing of its game.
   */
  readonly retired: ReadonlySet<string>;
}

/** Signals a source may deliver twice; a second copy in the same run with the same wall time is
 *  the same event. Across runs it is not: a restarted edition reads the running game again, dated
 *  by its first start, and that start must reach the builder to continue the session. */
const ONCE: ReadonlySet<string> = new Set(["app.start", "app.stop", "suspend", "resume"]);

function sameEvent(a: RawEvent, signal: CaptureSignal, at: number, run: number): boolean {
  if (a.run !== run || a.kind !== signal.kind || a.at !== at) return false;
  return !("appId" in signal) || ("appId" in a && a.appId === signal.appId);
}

const SIX_KEYS = Object.values(KEYS);
/** The keys beside the six: a version that knows only the six leaves them as they are. */
const BESIDE: readonly HistoryKey[] = [REVISIONS_KEY, EARLIER_KEY, NOTES_KEY];
const HISTORY_KEYS: readonly HistoryKey[] = [...SIX_KEYS, ...BESIDE];

/** A history with revisions may still say this version: it reads the same, and is written as the
 *  current one. */
const FORMER_REVISED_SCHEMA = 3;

/** A failed call of the data library, thrown so the history's callers see it as before. */
function settled<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new DataError(outcome.code, outcome.params);
  return outcome.value;
}

async function loadAll(data: Data): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const key of HISTORY_KEYS)
    out[key] = settled(await data.readDocument(datasetOf(key)))?.value;
  return out;
}

/** What a reset takes of the keys beside the six. The states and the notes stay: they are of
 *  games, and a session's note goes at the next compaction with no session to be of. */
const droppedByReset = (data: Record<string, unknown>) =>
  BESIDE.filter((key) => key !== NOTES_KEY && data[key] !== undefined);

const hasHistory = (data: Record<string, unknown>) =>
  [KEYS.raw, KEYS.sessions, KEYS.daily].some((key) => data[key] !== undefined);

/** What opening would find: `reset` when the history does not read, `read-only` when newer. */
function statusOf(
  data: Record<string, unknown>,
  meta: Meta | null,
  migrations: Migrations,
): StoreStatus {
  if (!meta) return hasHistory(data) ? "reset" : "ok";
  if (isNewer(data, meta)) return "read-only";
  return migrates(data, meta, migrations) ? "ok" : "reset";
}

const isFormerRevised = (data: Record<string, unknown>, meta: Meta) =>
  meta.schema === FORMER_REVISED_SCHEMA && readStored(data[REVISIONS_KEY]) !== null;

const isNewer = (data: Record<string, unknown>, meta: Meta) =>
  meta.schema > SCHEMA_VERSION && !isFormerRevised(data, meta);

const migrates = (data: Record<string, unknown>, meta: Meta, migrations: Migrations) =>
  meta.schema >= SCHEMA_VERSION || migrate(data, meta.schema, migrations) !== null;

const PURGED: readonly HistoryKey[] = [KEYS.raw, KEYS.sessions, KEYS.daily, KEYS.corrections];

/** A purge's changes: the history's records go, the meta and the pause stay. */
function purgeOf(values: Record<string, unknown>) {
  return (t: Transaction) => {
    for (const key of [...PURGED, ...BESIDE]) t.remove(datasetOf(key));
    for (const key of [KEYS.meta, KEYS.prefs]) t.write(datasetOf(key), values[key]);
  };
}

const NOTHING_SETTLED = { finalized: 0, expired: 0, rawDropped: 0, folded: 0, quotaDeleted: 0 };

const KEPT_ROOM = 10;

/**
 * The bounded local history: opens from storage, takes signals, compacts and merges. Every change that spans several keys is one commit.
 */
export class HistoryStore {
  private meta: Meta;
  private raw: RawEvent[] = [];
  private stored: Session[] = [];
  private daily: DailyAggregate[] = [];
  private corrections: Correction[] = [];
  private revisions: Revisions = NO_REVISIONS;
  /** Whether the revisions have their key: once written it follows them, even to none. */
  private keyed = false;
  /** When a mark was last given: none stands for a session that started later. */
  private markedAt = Number.NEGATIVE_INFINITY;
  /** The next number when a revision or a mark was last given, kept with them: a version that
   *  goes back to a restore point of its own leaves it, and the numbers go on from there. */
  private floor = 0;
  private earlier: readonly EarlierTime[] = [];
  private notes: readonly NoteRecord[] = [];
  /** Whether the states and notes have their key, whatever it holds: once there, it follows them
   *  even to none, and a purge takes it. */
  private noted = false;
  /** The keys a failed write may have reached; the next one takes them along. */
  private owed: readonly HistoryKey[] = [];
  private prefs: Prefs = { paused: false };
  private writes: Promise<void> = Promise.resolve();
  /** Events stamped since the raw log was last written. */
  private unsaved = false;
  /** Each key's text as the last commit wrote it. */
  private readonly committed = new Map<HistoryKey, string>();
  private policy: RetentionPolicy;
  private liveRun: number | null = null;
  // Set by closeRun: the edition's storage ends with its teardown, so nothing is written after it.
  private closed = false;
  /** Stored entries whose app id was decimal text, read as a number on opening. */
  private upgradedAppIds = 0;

  private constructor(
    private readonly data: Data,
    // The run's last writes go straight here: the library would start them after a teardown.
    private readonly kv: KeyValue,
    policy: RetentionPolicy,
    private statusValue: StoreStatus,
    device: string,
  ) {
    this.policy = policy;
    this.meta = { schema: SCHEMA_VERSION, nextSeq: 1, run: 0, overflow: 0, device };
  }

  /** Loads (and migrates) the history. Never throws on bad data: it resets or goes read-only instead. */
  static async open(kv: KeyValue, options: OpenOptions = {}): Promise<HistoryStore> {
    const policy = { ...DEFAULT_RETENTION, ...options.policy };
    const place = { data: options.data ?? (await openHistoryData(kv)), kv };
    const data = await loadAll(place.data);
    const meta = readMeta(data[KEYS.meta], options.newDeviceId);
    if (!meta) return HistoryStore.fresh(place, policy, data, options.newDeviceId ?? newDeviceId);
    if (isNewer(data, meta)) return HistoryStore.fromData(place, policy, "read-only", data, meta);
    if (meta.schema < SCHEMA_VERSION)
      return HistoryStore.upgrade(place, policy, data, meta, {
        ...MIGRATIONS,
        ...options.migrations,
      });
    return HistoryStore.current(place, policy, data, meta);
  }

  /** What opening the history would find, changing nothing: `reset` when it does not read. */
  static async inspect(data: Data, migrations: Migrations = {}): Promise<StoreStatus> {
    const loaded = await loadAll(data);
    const meta = readMeta(loaded[KEYS.meta], () => "");
    return statusOf(loaded, meta, { ...MIGRATIONS, ...migrations });
  }

  /** No readable meta: an empty history, or a reset when there was data. */
  private static async fresh(
    place: Place,
    policy: RetentionPolicy,
    data: Record<string, unknown>,
    makeDevice: () => string,
  ): Promise<HistoryStore> {
    const status = hasHistory(data) ? "reset" : "ok";
    const store = new HistoryStore(place.data, place.kv, policy, status, makeDevice());
    store.prefs = readPrefs(data[KEYS.prefs]);
    store.carryNotes(data[NOTES_KEY]);
    await store.persistAll();
    await store.dropBeside(droppedByReset(data));
    return store;
  }

  private static async current(
    place: Place,
    policy: RetentionPolicy,
    data: Record<string, unknown>,
    meta: Meta,
  ): Promise<HistoryStore> {
    const store = HistoryStore.fromData(place, policy, "ok", data, meta);
    const former = meta.schema !== SCHEMA_VERSION;
    store.meta.schema = SCHEMA_VERSION;
    await store.dropBeside(store.leftBeside(data[REVISIONS_KEY]));
    // Ids stored as decimal text are read as numbers and written back as numbers.
    if (former || store.upgradedAppIds > 0) await store.persistAll();
    return store;
  }

  /** An older schema: the registered steps in order, or a reset when one is missing. */
  private static async upgrade(
    place: Place,
    policy: RetentionPolicy,
    data: Record<string, unknown>,
    meta: Meta,
    migrations: Migrations,
  ): Promise<HistoryStore> {
    const migrated = migrate(data, meta.schema, migrations);
    const migratedMeta = migrated && readMeta(migrated[KEYS.meta], () => meta.device);
    const store = migrated
      ? HistoryStore.fromData(place, policy, "ok", migrated, migratedMeta ?? meta)
      : new HistoryStore(place.data, place.kv, policy, "reset", meta.device);
    // A reset keeps the user's pause, as the reset without meta and the purge do.
    if (!migrated) store.prefs = readPrefs(data[KEYS.prefs]);
    store.carryNotes(data[NOTES_KEY]);
    store.meta.schema = SCHEMA_VERSION;
    await store.persistAll();
    if (!migrated) await store.dropBeside(droppedByReset(data));
    return store;
  }

  private static fromData(
    place: Place,
    policy: RetentionPolicy,
    status: StoreStatus,
    data: Record<string, unknown>,
    meta: Meta,
  ): HistoryStore {
    const store = new HistoryStore(place.data, place.kv, policy, status, meta.device);
    store.meta = { ...meta };
    // An aggregate without a device belongs to this device.
    const withDevice = (v: unknown) =>
      isObject(v) && v.device === undefined ? { ...v, device: meta.device } : v;
    const read = <T>(key: string, valid: (v: unknown) => v is T): T[] => {
      if (!Array.isArray(data[key])) return [];
      const items = (data[key] as unknown[]).map((v) => {
        const upgraded = withNumericAppId(v);
        if (upgraded !== v) store.upgradedAppIds++;
        return upgraded;
      });
      return items.filter(valid);
    };
    store.raw = read(KEYS.raw, isRawEvent);
    store.stored = read(KEYS.sessions, isSession);
    store.daily = read(KEYS.daily, (v): v is DailyAggregate => isDailyAggregate(withDevice(v))).map(
      (d) => withDevice(d) as DailyAggregate,
    );
    store.corrections = read(KEYS.corrections, isCorrection);
    store.earlier = read(EARLIER_KEY, isEarlierTime);
    store.carryNotes(data[NOTES_KEY]);
    store.prefs = readPrefs(data[KEYS.prefs]);
    // A newer history may keep them another way.
    if (status === "ok") store.readRevisions(data[REVISIONS_KEY]);
    const maxSeq = store.raw.reduce((m, e) => Math.max(m, e.seq), store.lastNumber());
    store.meta.nextSeq = Math.max(store.meta.nextSeq, maxSeq + 1, store.floor);
    return store;
  }

  /** Whether the history reads and writes normally. */
  get status(): StoreStatus {
    return this.statusValue;
  }

  /** True while capture is paused. */
  get paused(): boolean {
    return this.prefs.paused;
  }

  /** When the user last paused or resumed it; 0 before the first time. */
  get pausedAt(): number {
    return this.prefs.pausedAt ?? 0;
  }

  /** Whose play the statistics showed last, as kept. */
  get scope(): string | undefined {
    return this.prefs.scope;
  }

  /** False when the history is of a newer version and must not be overwritten. */
  get writable(): boolean {
    return this.statusValue !== "read-only";
  }

  /** The number of the capture run in progress, or null before one starts. */
  get currentRun(): number | null {
    return this.liveRun;
  }

  /** Wall time of the newest raw event, or null with none. */
  get lastAt(): number | null {
    return this.raw.length > 0 ? this.raw[this.raw.length - 1].at : null;
  }

  /** Raw events held now. */
  get rawCount(): number {
    return this.raw.length;
  }

  /** Raw events dropped so far for lack of room. */
  get overflow(): number {
    return this.meta.overflow;
  }

  /** This device's id in the history. */
  get device(): string {
    return this.meta.device;
  }

  /** Changes the retention from now on; the keys given replace the current ones. */
  setPolicy(policy: Partial<RetentionPolicy>): void {
    this.policy = { ...this.policy, ...policy };
  }

  get keepsEvents(): boolean {
    return this.policy.keepEvents === true;
  }

  /** Starts a new capture run (one per edition start). */
  async startRun(): Promise<number> {
    this.meta.run += 1;
    this.liveRun = this.meta.run;
    await this.persist([KEYS.meta]);
    return this.liveRun;
  }

  /** Stamps and stores one signal. Returns null when paused, read-only or no run is active.
   *  `held` keeps it in memory until the next `save`, `flush` or write of the raw log. */
  async append(
    signal: CaptureSignal,
    at: number,
    mono: number,
    held = false,
  ): Promise<RawEvent | null> {
    if (this.closed || this.prefs.paused || !this.writable || this.liveRun === null) return null;
    const run = this.liveRun;
    if (ONCE.has(signal.kind) && this.raw.some((e) => sameEvent(e, signal, at, run))) return null;
    const event = this.stamp(signal, at, mono);
    this.unsaved = true;
    if (!held) await this.save();
    return event;
  }

  /** When a signal told late is to be stored: after the play its run already tells of. */
  timely(told: Moment): Moment {
    const last = this.raw.at(-1);
    if (last?.run !== this.liveRun || last.at <= told.at) return told;
    const { raw, moment } = roomFor(this.raw, this.liveRun, told);
    this.raw = raw;
    return moment;
  }

  /** Writes the events held since the raw log was last written. */
  save(): Promise<void> {
    return this.unsaved ? this.persist([KEYS.raw, KEYS.meta]) : this.writes;
  }

  /** Ends the run and starts its writes before returning, ahead of anything queued: the edition's
   *  storage ends with its teardown, so a write started later would be refused.
   *  Nothing is stored after it: what was queued earlier holds an older copy and is dropped. */
  closeRun(at: number, mono: number): Promise<void> {
    if (this.closed || this.prefs.paused || !this.writable || this.liveRun === null) {
      return Promise.resolve();
    }
    this.stamp({ kind: "run.stop" }, at, mono);
    this.closed = true;
    this.unsaved = false;
    const values = this.snapshot();
    const done = Promise.all(
      [KEYS.raw, KEYS.meta].map(async (key) => this.kv.set(key, values[key])),
    );
    const next = this.writes.then(() => done.then(() => undefined));
    this.writes = next.catch(() => undefined);
    return next;
  }

  private stamp(signal: CaptureSignal, at: number, mono: number): RawEvent {
    const event = { ...signal, seq: this.meta.nextSeq++, run: this.liveRun, at, mono } as RawEvent;
    this.raw.push(event);
    if (this.raw.length > this.mostEvents) this.trimRaw();
    return event;
  }

  private get mostEvents(): number {
    return this.policy.maxRawEvents * (this.policy.keepEvents ? KEPT_ROOM : 1);
  }

  /** A full log lets go of what changes no session first, then of its oldest power readings, which
   *  only the stretches are made from, and only then of its oldest events. */
  private trimRaw(): void {
    const lean = withoutSpare(this.raw);
    const most = this.mostEvents;
    const read = withoutReadings(lean, lean.length - most);
    this.raw = read.slice(Math.max(0, read.length - most));
    this.meta.overflow += lean.length - this.raw.length;
  }

  /** The history at `now`. Records past the retention that no compaction has folded yet are
   *  folded here too, so a total never drops them in between. */
  view(now: number, options: Partial<BuilderOptions> = {}, tzOffsetMin = 0): HistoryView {
    const { retained, scope, open, report } = this.reading(now, options, tzOffsetMin);
    const { sessions, excluded } = readSessions(retained, scope);
    const { revisions, retired } = retained;
    return {
      sessions,
      open,
      daily: retained.daily.filter((d) => d.end >= now - this.policy.aggregateDays * DAY),
      report,
      device: this.meta.device,
      ...(this.meta.otherEditions && { otherEditions: this.meta.otherEditions }),
      ...(isEdited(retained) && {
        revised: { revisions, excluded, observed: observedIn(retained), retired },
      }),
      ...(this.earlier.length > 0 && { earlier: this.earlier }),
      ...(this.notes.length > 0 && { notes: this.notesOf([...sessions, ...excluded]) }),
    };
  }

  private notesOf(shown: readonly Session[]): NotesView {
    const own = this.meta.device;
    return notesView(
      this.notes,
      own,
      new Set(shown.map((s) => exportId(s, own))),
      madeFrom(this.revisions.revisions),
    );
  }

  /** The records at `now`, the sessions still rebuilt from the log among them. */
  private reading(now: number, options: Partial<BuilderOptions>, tzOffsetMin: number) {
    const built = this.built(now, options);
    const scope: FoldScope = { live: [], device: this.meta.device, tzOffsetMin };
    const horizon = now - this.policy.retentionDays * DAY;
    const all = {
      ...this.retained(),
      stored: this.unretired(mergeSessions(this.stored, built.sessions)),
    };
    const { retained } = foldOldest(all, Number.POSITIVE_INFINITY, scope, horizon);
    return { retained, scope, open: this.unretired(built.open), report: built.report };
  }

  private readRevisions(stored: unknown): void {
    const read = readStored(stored);
    const { revisions, retired } = read ?? NO_REVISIONS;
    this.revisions = { revisions, retired };
    this.keyed = stored !== undefined;
    this.markedAt = read?.asOf ?? unstamped(retired);
    this.floor = read?.next ?? 0;
  }

  /** The keys beside the six that are not to stay: both when a version that knows only the six
   *  purged the history since they were written, the revisions' when its value does not read. */
  private leftBeside(stored: unknown): readonly HistoryKey[] {
    const read = readStored(stored);
    if (isPurgedSince(read?.seen, this.kept())) return BESIDE;
    return stored !== undefined && !read ? [REVISIONS_KEY] : [];
  }

  private kept() {
    return { raw: this.raw, stored: this.stored, daily: this.daily };
  }

  /** Takes keys beside the six out of the storage with what they hold; the next number stays. */
  private async dropBeside(keys: readonly HistoryKey[]): Promise<void> {
    if (keys.length === 0) return;
    this.revisions = NO_REVISIONS;
    this.keyed = false;
    this.markedAt = Number.NEGATIVE_INFINITY;
    if (keys.includes(EARLIER_KEY)) this.earlier = [];
    if (keys.includes(NOTES_KEY)) [this.notes, this.noted] = [[], false];
    const meta = { ...this.meta };
    await this.enqueue(async () => {
      for (const key of keys) this.committed.delete(key);
      const gone = (t: Transaction) => {
        for (const key of keys) t.remove(datasetOf(key));
        t.write(datasetOf(KEYS.meta), meta);
      };
      settled(await this.data.transaction(gone));
    });
  }

  /** The sessions without the ones that are not to come back. */
  private unretired(sessions: Session[]): Session[] {
    if (this.revisions.retired.size === 0) return sessions;
    return sessions.filter((s) => !this.isRetired(s));
  }

  /** The sessions the log makes. */
  private built(now: number, options: Partial<BuilderOptions>, raw = this.raw): BuildResult {
    return withoutMasked(buildSessions(raw, now, options, this.liveRun));
  }

  /** Takes out of the log what tells of sessions that are not to come back. */
  private letGo(now: number, options: Partial<BuilderOptions>): void {
    if (this.revisions.retired.size === 0) return;
    const build = (raw: readonly RawEvent[]) =>
      buildSessions(raw, now, { ...options, minSessionMs: 1 }, this.liveRun);
    const isGone = (s: Session) => this.isRetired(s);
    const gone = new Set(
      build(this.raw)
        .sessions.filter(isGone)
        .map((s) => s.id),
    );
    const recorded = new Set(this.stored.map((s) => s.id));
    this.raw = [...withoutGone(this.raw, { gone, recorded, build })];
  }

  /** A mark stands for a session that started by the time marks were last given: a later one
   *  under the same number is another session. */
  private isRetired(s: Session): boolean {
    return s.start <= this.markedAt && isMarked(s, this.revisions.retired, this.meta.device);
  }

  /** Takes out the marks whose number a later session has. A version that went back to a restore
   *  point gave the number again, and it names that session now. */
  private freeMarks(sessions: readonly Session[]): void {
    const { revisions, retired } = this.revisions;
    const later = sessions.filter((s) => s.start > this.markedAt);
    const again = new Set(later.map((s) => sessionMark(s, this.meta.device)));
    const left = [...retired].filter((mark) => !again.has(mark));
    if (left.length < retired.size) this.revisions = { revisions, retired: new Set(left) };
  }

  /** Says when marks were given, when there are more than `before`. */
  private dateMarks(before: number, now: number): void {
    if (this.revisions.retired.size === before) return;
    this.markedAt = Math.max(this.markedAt, now);
    this.floor = this.meta.nextSeq;
  }

  /** The highest number in the ids this device gave. */
  private lastNumber(): number {
    const own = `${this.meta.device}/r`;
    const made = [...this.revisions.revisions, ...this.notes].filter((r) => r.id.startsWith(own));
    return made.reduce(
      (last, r) => Math.max(last, Number(r.id.slice(own.length))),
      lastNumbered(this.stored),
    );
  }

  /** Sets a closed session's active time, whole minutes up to the session's own length; false for
   *  an open or unknown session or a bad time. */
  async correct(
    sessionId: string,
    activeMs: number,
    now: number,
    options: Partial<BuilderOptions> = {},
  ): Promise<boolean> {
    if (!Number.isInteger(activeMs / MINUTE) || activeMs < MINUTE || !this.writable) return false;
    const session = this.view(now, options).sessions.find((s) => s.id === sessionId);
    if (!session || activeMs > longestTimeOf(session)) return false;
    if (session.revised) return this.correctRevised(sessionId, activeMs, now, options);
    this.corrections = [
      ...this.corrections.filter((c) => c.sessionId !== sessionId),
      { sessionId, activeMs, at: now },
    ];
    await this.persist([KEYS.corrections]);
    return true;
  }

  /** A session with revisions gets one more: corrections are for sessions as observed. */
  private async correctRevised(
    session: string,
    activeMs: number,
    now: number,
    options: Partial<BuilderOptions>,
  ): Promise<boolean> {
    return (await this.revise({ kind: "times", session, activeMs }, now, options)).ok;
  }

  /** Takes a session's correction back; false when it has none. */
  async uncorrect(sessionId: string): Promise<boolean> {
    const corrections = this.corrections.filter((c) => c.sessionId !== sessionId);
    if (!this.writable || corrections.length === this.corrections.length) return false;
    this.corrections = corrections;
    await this.persist([KEYS.corrections]);
    return true;
  }

  /**
   * Makes a revision of closed sessions, or says why not. What was observed stays as it was, and
   * the write is whole or nothing.
   */
  async revise(
    change: SessionChange,
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): Promise<RevisionOutcome> {
    const proposal = this.proposed(change, now, options, tzOffsetMin);
    if (typeof proposal === "string") return { ok: false, reason: proposal };
    const { revision, crosses } = proposal;
    await this.orAsBefore(() => {
      this.meta.nextSeq += 1;
      this.floor = this.meta.nextSeq;
      const revisions = joinRevisions(this.revisions.revisions, [revision]);
      this.revisions = { ...this.revisions, revisions };
      return this.persist([REVISIONS_KEY, KEYS.meta]);
    });
    return { ok: true, revision: revision.id, crosses };
  }

  /** What `revise` would answer, changing nothing. */
  previewRevision(
    change: SessionChange,
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): RevisionPreview {
    const proposal = this.proposed(change, now, options, tzOffsetMin);
    if (typeof proposal === "string") return { ok: false, reason: proposal };
    return { ok: true, crosses: proposal.crosses };
  }

  private proposed(
    change: SessionChange,
    now: number,
    options: Partial<BuilderOptions>,
    tzOffsetMin: number,
  ) {
    if (!this.writable) return "read-only";
    return propose(change, this.ground(now, options, tzOffsetMin));
  }

  /**
   * Deletes sessions for good, excluded or not: only their marks stay, which name no game, so
   * that no file brings them back. False when one is unknown, still going on or only a part of what
   * was observed.
   */
  async removeForGood(
    sessionIds: readonly string[],
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): Promise<boolean> {
    const units = this.removable(sessionIds, now, options, tzOffsetMin);
    if (!units) return false;
    await this.orAsBefore(() => {
      this.settle(now, options, tzOffsetMin);
      this.letOut(units, now, options, tzOffsetMin);
      this.dropLostNotes(this.built(now, options));
      return this.persistRecords();
    });
    return true;
  }

  private letOut(
    units: readonly Unit[],
    now: number,
    options: Partial<BuilderOptions>,
    tzOffsetMin: number,
  ): void {
    const { sessions: live } = this.built(now, options);
    const marks = this.revisions.retired.size;
    this.keep(without(this.retained(), units, { live, device: this.meta.device, tzOffsetMin }));
    this.dateMarks(marks, now);
    this.letGo(now, options);
  }

  /** Whether `removeForGood` would delete them. */
  canRemove(
    sessionIds: readonly string[],
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): boolean {
    return this.removable(sessionIds, now, options, tzOffsetMin) !== null;
  }

  private removable(
    sessionIds: readonly string[],
    now: number,
    options: Partial<BuilderOptions>,
    tzOffsetMin: number,
  ): Unit[] | null {
    return this.writable ? removable(sessionIds, this.ground(now, options, tzOffsetMin)) : null;
  }

  /** What a change is read against: the sessions still rebuilt from the log among the others. */
  private ground(now: number, options: Partial<BuilderOptions>, tzOffsetMin: number): Ground {
    const { retained, scope, open } = this.reading(now, options, tzOffsetMin);
    return {
      retained,
      scope,
      open,
      now,
      horizon: now - this.policy.retentionDays * DAY,
      options: { ...DEFAULT_BUILDER_OPTIONS, ...options },
      number: this.meta.nextSeq,
    };
  }

  /**
   * Gives a game one of the states, or none with null, for an account or for none. False when the
   * history is read-only, the game or the account is not one, or there is no room for it.
   * @since 0.3.0
   */
  setGameState(
    appId: number,
    state: GameState | null,
    account: string | undefined,
    now: number,
  ): Promise<boolean> {
    return this.keepNote(
      { kind: "state", appId, ...(account !== undefined && { account }), state },
      now,
    );
  }

  /**
   * Writes the note of a game or of a closed session, an empty text removing it. False when the
   * history is read-only, the text is longer than `MAX_NOTE_LENGTH`, the game or the account is
   * not one, the history has no such session, or there is no room for it.
   * @since 0.3.0
   */
  async setNote(
    of: NoteSubject,
    text: string,
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): Promise<boolean> {
    const change = noteChange(of, text.trim(), this.meta.device);
    if (change.kind === "session-note" && !this.shows(change.session, now, options, tzOffsetMin))
      return false;
    return this.keepNote(change, now);
  }

  /** Whether a closed session is in the history, among the ones that read or the ones taken out. */
  private shows(
    id: string,
    now: number,
    options: Partial<BuilderOptions>,
    tzOffsetMin: number,
  ): boolean {
    const { sessions, revised } = this.view(now, options, tzOffsetMin);
    const own = this.meta.device;
    return [...sessions, ...(revised?.excluded ?? [])].some((s) => exportId(s, own) === id);
  }

  /** Keeps a state or a note as a record of its own; what already holds is not written again. */
  private async keepNote(change: NoteChange, now: number): Promise<boolean> {
    const record = recordOf(change, this.notes, `${this.meta.device}/r${this.meta.nextSeq}`, now);
    if (!this.writable || !isNoteRecord(record)) return false;
    if (saysAlready(this.notes, change, madeFrom(this.revisions.revisions))) return true;
    const next = newestNotes([...this.notes, record]);
    if (!fitsShare(next, this.notes, this.policy.quotaBytes)) return false;
    await this.orAsBefore(() => {
      this.meta.nextSeq += 1;
      this.hold(next);
      // The revisions' key goes along: it says what the history held when this was written.
      return this.persist([NOTES_KEY, REVISIONS_KEY, KEYS.meta]);
    });
    return true;
  }

  /** The states and notes held from now on; their key is written from the first one on. */
  private hold(records: readonly NoteRecord[]): void {
    this.notes = records;
    this.noted ||= records.length > 0;
  }

  /** The states and notes as stored. A history that starts over keeps them: they follow no
   *  schema, and the next number stays past theirs. */
  private carryNotes(stored: unknown): void {
    this.notes = readNotes(stored);
    this.noted = stored !== undefined;
    this.meta.nextSeq = Math.max(this.meta.nextSeq, this.lastNumber() + 1);
  }

  /** The full ids the history names sessions by: the ones kept, the ones the log still builds
   *  and the ones its revisions made. */
  private namedSessions({ sessions, open }: BuildResult): Set<string> {
    const own = this.meta.device;
    const held = this.unretired([...this.stored, ...sessions, ...open]);
    return new Set([
      ...held.map((s) => exportId(s, own)),
      ...madeSessions(this.revisions.revisions),
    ]);
  }

  /** A session's note goes with it: folded into a day or deleted, it has no name left. */
  private dropLostNotes(built: BuildResult): void {
    if (this.notes.length > 0) this.notes = heldNotes(this.notes, this.namedSessions(built));
  }

  /**
   * Adds what an export file holds and this history lacks; null when read-only. Entries are
   * checked against the history as it stands, never against each other: a file counts nothing
   * twice, so only what is already here can make an entry a repeat.
   */
  async merge(
    file: ExportFile,
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): Promise<MergeReport | null> {
    if (!this.writable) return null;
    return this.orAsBefore(() => {
      // A file may know of numbers this device gave and no longer has.
      this.meta.nextSeq = Math.max(this.meta.nextSeq, lastGiven(file, this.meta.device) + 1);
      this.settle(now, options, tzOffsetMin);
      const matched = this.matchedFile(file, now, options, tzOffsetMin);
      const beside = { malformed: file.malformed, earlier: file.earlier, notes: file.notes };
      return this.take(matched, beside, now, options, tzOffsetMin);
    });
  }

  /**
   * Brings what another edition's file holds and this history lacks, in one write: a play both
   * recorded stays once, as the one that holds more of it. What cannot come yet, since a session
   * here may still go on, stays out. Null when read-only.
   */
  async join(
    file: HandedFile,
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): Promise<JoinReport | null> {
    if (!this.writable) return null;
    const later = takenIn(file, this.goingOn(now, options), this.meta.device);
    const due = leavingOut(file, later);
    const { left, giving, isFree } = this.settledTwice(due, now, options, tzOffsetMin);
    const isWhole = isFree && later.size === 0;
    const preview = this.previewFile(left, now, options, tzOffsetMin);
    const trimmed = withoutOverlap(this.view(now, options, tzOffsetMin), file.device);
    const isSame = giving.length === 0 && trimmed.size === 0;
    const isNewEdition = await this.keepEdition(file.device);
    if (isSame && !this.hasNews(left, preview)) return { isNew: isNewEdition, isWhole };
    await this.orAsBefore(() => {
      this.meta.nextSeq = Math.max(this.meta.nextSeq, lastGiven(left, this.meta.device) + 1);
      const gone = giving.flatMap(({ from }) => from);
      const units = this.removable(gone, now, options, tzOffsetMin) ?? [];
      this.settle(now, options, tzOffsetMin);
      this.hold(notesMoved(this.notes, giving));
      this.stored = this.stored.map((s) => trimmed.get(s.id) ?? s);
      this.letOut(units, now, options, tzOffsetMin);
      const matched = this.matchedFile(left, now, options, tzOffsetMin);
      return this.take(matched, left, now, options, tzOffsetMin);
    });
    return { isNew: true, isWhole };
  }

  private async keepEdition(device = this.meta.device): Promise<boolean> {
    const { device: own, otherEditions = [] } = this.meta;
    if (device === own || otherEditions.includes(device)) return false;
    this.meta.otherEditions = [...otherEditions, device];
    await this.persist([KEYS.meta]);
    return true;
  }

  /** The sessions here that starting their game again could go on with, the shortest too. */
  private goingOn(now: number, options: Partial<BuilderOptions>): Session[] {
    const ground = { now, options: { ...DEFAULT_BUILDER_OPTIONS, ...options } };
    const { sessions, open } = this.built(now, { ...options, minSessionMs: 0 });
    return [...open, ...sessions.filter((s) => mayGoOn(s, ground))];
  }

  /** What is left of a file once each play recorded twice has its place, and the sessions here
   *  that give theirs: only to ones that come in, or are here. */
  private settledTwice(
    file: ExportFile,
    now: number,
    options: Partial<BuilderOptions>,
    tzOffsetMin: number,
  ): SettledTwice {
    const view = this.view(now, options, tzOffsetMin);
    const { file: left, giving } = withoutTwice(file, view);
    if (giving.length === 0) return { left, giving, isFree: true };
    const held = [...view.sessions, ...view.open, ...(view.revised?.observed ?? [])];
    const { added } = this.matchedFile(left, now, options, tzOffsetMin);
    const ends = new Map(left.sessions.map(({ session }) => [session.id, session.end]));
    const isWholeHere = (s: Session) => s.end >= (ends.get(exportId(s, view.device)) ?? s.end);
    const here = new Set([
      ...held.filter(isWholeHere).map((s) => exportId(s, view.device)),
      ...added.sessions.map(({ session }) => session.id),
    ]);
    const isFree = ({ from }: GivenPlace) => this.canRemove(from, now, options, tzOffsetMin);
    const isTaken = (place: GivenPlace) =>
      place.to.every((id) => here.has(id)) && notesFit(place, this.notes, file.notes);
    const refused = giving.filter((place) => !isFree(place) || !isTaken(place));
    return {
      left: leavingOut(left, new Set(refused.flatMap(({ to }) => to))),
      giving: giving.filter((place) => !refused.includes(place)),
      isFree: refused.every(isFree),
    };
  }

  private hasNews({ earlier = [], notes = [] }: ExportFile, found: ImportPreview): boolean {
    const { sessions, days, revised, removed } = found;
    const totals = newerTotals(earlier, this.earlier).length;
    const written = newerNotes(notes, this.notes).length;
    return [sessions.added, days.added, revised, removed, totals, written].some(Boolean);
  }

  /** Puts one account's records in the name of another, or of none; false when it has none. */
  async reassign(from: string, to: string | undefined): Promise<boolean> {
    const { revisions, retired } = this.revisions;
    const held: readonly (readonly object[])[] = [
      this.stored,
      this.daily,
      this.earlier,
      this.notes,
      revisions,
    ];
    const isOf = (r: { readonly account?: unknown }) => r.account === from;
    if (!this.writable || !held.some((records) => records.some(isOf))) return false;
    await this.orAsBefore(() => {
      this.stored = reassigned(this.stored, from, to);
      this.daily = reassigned(this.daily, from, to);
      this.earlier = newestTotals(reassigned(this.earlier, from, to));
      this.hold(newestNotes(notesReassigned(this.notes, from, to)));
      this.revisions = { revisions: revisionsReassigned(revisions, from, to), retired };
      return this.persistRecords();
    });
    return true;
  }

  /** Lets go of what was played before an instant, for a history deleted then in another
   *  edition; a session it falls in keeps the rest. */
  async forget(before: number, now: number, options: Partial<BuilderOptions> = {}): Promise<void> {
    if (!this.writable) return;
    await this.orAsBefore(async () => {
      this.owed = [...SIX_KEYS, ...this.moreKeys()];
      const given = (r: { readonly at: number }) => r.at >= before;
      const { sessions, open } = this.built(now, options);
      const closed = closedOver(this.raw, this.unretired(sessions), before);
      const standing = new Map(
        standingAt(this.raw, this.liveRun, open, before).map((e) => [e.seq, e]),
      );
      this.raw = this.raw
        .map((e) => standing.get(e.seq) ?? e)
        .filter((e) => standing.has(e.seq) || !tellsOf(e, closed))
        .filter((e) => given(e) || e.kind === "account");
      this.stored = mergeSessions(this.stored, closed).flatMap((s) => fromOn(s, before) ?? []);
      this.daily = this.daily.filter((d) => d.start >= before);
      const { revisions, retired } = this.revisions;
      this.revisions = { revisions: revisions.filter(given), retired };
      this.earlier = this.earlier.filter(given);
      this.notes = this.notes.filter(given);
      await this.compact(now, options);
    });
  }

  /** What `merge` would do with a file, changing nothing. */
  previewFile(
    file: ExportFile,
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): ImportPreview {
    const preview = previewOf(this.matchedFile(file, now, options, tzOffsetMin), restOfFile(file));
    return { ...preview, ...statesIn(file, this.notes) };
  }

  /** What `mergePlan` would do, changing nothing; or why the plan is not used. */
  previewPlan(
    plan: ImportPlan,
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): ImportPreview | PlanRefusal {
    const found = this.matchedPlan(plan, now, options, tzOffsetMin);
    return typeof found === "string" ? found : previewOf(found.matched, found.read);
  }

  /**
   * Adds what a plan holds and this history lacks, in one write; null when read-only. What is in
   * doubt stays out, and the same plan again adds nothing.
   */
  async mergePlan(
    plan: ImportPlan,
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): Promise<MergeReport | PlanRefusal | null> {
    if (!this.writable) return null;
    const found = this.matchedPlan(plan, now, options, tzOffsetMin);
    if (typeof found === "string") return found;
    const beside = {
      malformed: malformedIn(found.read.leftOut),
      earlier: totalsOf(found.read.totals, plan, now, this.earlier),
    };
    return this.orAsBefore(() => this.take(found.matched, beside, now, options, tzOffsetMin));
  }

  private matchedFile(
    file: ExportFile,
    now: number,
    options: Partial<BuilderOptions>,
    tzOffsetMin: number,
  ): Matched {
    return matchFile(file, this.view(now, options, tzOffsetMin), this.matchScope(now, tzOffsetMin));
  }

  private matchedPlan(
    plan: ImportPlan,
    now: number,
    options: Partial<BuilderOptions>,
    tzOffsetMin: number,
  ): { readonly read: ReadPlan; readonly matched: Matched } | PlanRefusal {
    const read = readPlan(plan, now);
    if (typeof read === "string") return read;
    const view = this.view(now, options, tzOffsetMin);
    const matched = matchPlan(read.file, view, this.matchScope(now, tzOffsetMin));
    return this.fits(matched.change, now, tzOffsetMin) ? { read, matched } : "too-large";
  }

  private matchScope(now: number, tzOffsetMin: number): MatchScope {
    return {
      tzOffsetMin,
      oldest: now - this.policy.aggregateDays * DAY,
      whole: now - this.policy.retentionDays * DAY,
    };
  }

  /** Runs an import or a purge, and leaves the history as it was when it cannot be written, but for what was
   *  recorded meanwhile. */
  private async orAsBefore<T>(run: () => Promise<T>): Promise<T> {
    const [raw, retained, status] = [this.raw, this.retained(), this.statusValue];
    const [earlier, notes, noted] = [this.earlier, this.notes, this.noted];
    const { nextSeq: next, overflow } = this.meta;
    try {
      return await run();
    } catch (error) {
      const tried = this.moreKeys();
      this.raw = [...raw, ...this.raw.filter((e) => e.seq >= next && !raw.includes(e))];
      this.keep(retained);
      this.earlier = earlier;
      [this.notes, this.noted] = [notes, noted];
      this.statusValue = status;
      this.meta.overflow = overflow;
      // The write may have reached the storage in part: the next one leaves nothing out.
      this.committed.clear();
      this.owed = [...SIX_KEYS, ...tried, ...this.moreKeys()];
      void this.persistAll().catch(() => undefined);
      throw error;
    }
  }

  /** Makes a matched import's change and writes it, with the compaction that follows, at once. */
  private async take(
    { change, added, doubtful, displaced, unsure, revised, removed }: Matched,
    { malformed, earlier = [], notes = [] }: Pick<ExportFile, "malformed" | "earlier" | "notes">,
    now: number,
    options: Partial<BuilderOptions>,
    tzOffsetMin: number,
  ): Promise<MergeReport> {
    const marks = this.revisions.retired.size;
    this.keep(this.changed(change, now));
    this.dateMarks(marks, now);
    const totals = newerTotals(earlier, this.earlier);
    this.earlier = newestTotals([...this.earlier, ...totals]);
    const came = this.takeNotes(notes, now, options);
    this.meta.nextSeq = Math.max(this.meta.nextSeq, this.lastNumber() + 1);
    if (isEdited(change.brought)) this.floor = this.meta.nextSeq;
    await this.compact(now, options, tzOffsetMin);
    const inDoubt = doubtful.sessions.length + doubtful.daily.length + displaced + unsure;
    return {
      sessions: added.sessions.length,
      daily: added.daily.length,
      malformed,
      ...(inDoubt > 0 && { doubtful: inDoubt }),
      ...(revised > 0 && { revised }),
      ...(removed > 0 && { removed }),
      ...(totals.length > 0 && { earlier: totals.length }),
      ...countNotes(came),
    };
  }

  /** Joins the states and notes a file or a backup brings, the newest of each subject holding,
   *  and gives the ones that came. Those of sessions the history does not have stay out, and
   *  all of them when together they pass their room. */
  private takeNotes(
    brought: readonly NoteRecord[],
    now: number,
    options: Partial<BuilderOptions>,
  ): NoteRecord[] {
    if (brought.length === 0) return [];
    const named = this.namedSessions(this.built(now, options));
    const newer = newerNotes(heldNotes(brought, named), this.notes);
    const joined = newestNotes([...this.notes, ...newer]);
    if (!fitsShare(joined, this.notes, this.policy.quotaBytes)) return [];
    this.hold(joined);
    return newer;
  }

  /** Whether the history holds this change too, folded as the retention asks: an import never
   *  takes the room of what was recorded here, in bytes or in sessions kept whole. */
  private fits(change: Change, now: number, tzOffsetMin: number): boolean {
    if (change.sessions.length + change.daily.length === 0) return true;
    const joined = this.changed(change, now);
    const scope = { live: [], device: this.meta.device, tzOffsetMin };
    const horizon = now - this.policy.retentionDays * DAY;
    const { retained } = foldOldest(joined, Number.POSITIVE_INFINITY, scope, horizon);
    return (
      retained.stored.length <= this.policy.maxSessions &&
      this.bytesOf(retained) <= this.policy.quotaBytes
    );
  }

  /** The records after an import's change, the time the user set on its sessions included. */
  private changed({ sessions, daily, dropped, aside, brought }: Change, now: number): Retained {
    const own = this.meta.device;
    const taken = sessions.map((s) => ({ ...s, session: backHome(s.session, own) }));
    const corrections = taken.flatMap(({ session, correctedMs, correctedAt = now }) =>
      correctedMs === undefined
        ? []
        : [{ sessionId: session.id, activeMs: correctedMs, at: correctedAt }],
    );
    const staying = this.daily.filter((d) => !dropped.has(dailyKey(d)));
    const days = new Map([...staying, ...daily].map((d) => [dailyKey(d), d]));
    const goes = (s: Session) => aside.has(s.id) || isMarked(s, brought.retired, own);
    return {
      revisions: joinRevisions(this.revisions.revisions, brought.revisions),
      retired: new Set([...this.revisions.retired, ...brought.retired]),
      stored: mergeSessions(
        this.stored.filter((s) => !goes(s)),
        taken.map((s) => s.session),
      ),
      daily: [...days.values()].sort(
        (a, b) => a.start - b.start || dailyKey(a).localeCompare(dailyKey(b)),
      ),
      corrections: latest([...this.corrections, ...corrections, ...brought.corrections]),
    };
  }

  /** Finalizes old sessions, drops raw events nobody needs and applies the retention. */
  async compact(
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): Promise<CompactReport> {
    const report = this.settle(now, options, tzOffsetMin);
    if (this.writable) await this.persistRecords();
    return report;
  }

  /** A compaction in memory: whoever calls it writes it. */
  private settle(
    now: number,
    options: Partial<BuilderOptions>,
    tzOffsetMin: number,
  ): CompactReport {
    const built = this.built(now, options);
    if (this.policy.keepEvents) return { ...built.report, ...NOTHING_SETTLED, bytes: this.bytes() };
    this.freeMarks([...this.stored, ...built.sessions, ...built.open]);
    const marks = this.revisions.retired.size;
    const cutoff = now - this.policy.rawKeepMs;
    const ended = built.sessions.filter((s) => s.end < cutoff);
    const final = this.unretired(ended);
    const rawBefore = this.raw.length;
    this.raw = rawToKeep(this.raw, {
      built,
      cutoff,
      // One that is not to come back needs its events no longer either.
      finalIds: new Set(ended.map((s) => s.id)),
      nextSeq: this.meta.nextSeq,
    });
    // One that is not to come back is here again only through a version that does not know it.
    this.stored = this.unretired(mergeSessions(this.stored, final));
    this.letGo(now, options);
    const live = this.built(now, options);
    const orphaned = this.dropOrphans(live.sessions);
    const scope: FoldScope = {
      live: this.unretired(live.sessions),
      device: this.meta.device,
      tzOffsetMin,
    };
    // Past the retention the detail goes and the daily totals stay.
    const horizon = now - this.policy.retentionDays * DAY;
    const retired = this.fold(Number.POSITIVE_INFINITY, scope, horizon);
    const capped = this.fold(this.stored.length - this.policy.maxSessions, scope);
    const dailyBefore = this.daily.length;
    this.daily = unexpired(this.daily, now, this.policy.aggregateDays);
    const expired = dailyBefore - this.daily.length;
    const quota = fitQuota(
      this.retained(),
      (retained) => this.bytesOf(retained),
      this.policy.quotaBytes,
      now,
      scope,
    );
    this.keep(quota.retained);
    this.dateMarks(marks, now);
    const known = new Set([...this.stored, ...live.sessions].map((s) => s.id));
    this.corrections = this.corrections.filter((c) => known.has(c.sessionId));
    this.dropLostNotes(live);
    return {
      ...built.report,
      finalized: final.length,
      expired,
      rawDropped: rawBefore - this.raw.length,
      folded: retired + capped + quota.folded,
      quotaDeleted: quota.deleted,
      ...(orphaned > 0 && { orphaned }),
      bytes: this.bytes(),
    };
  }

  /** Drops the revisions with no session left to act on, and counts them. Folding takes its own
   *  along, so these are of sessions a version that does not know them folded or deleted. */
  private dropOrphans(live: readonly Session[]): number {
    const { revisions, retired } = this.revisions;
    if (revisions.length === 0) return 0;
    const own = this.meta.device;
    const here = [...this.stored, ...live].map((s) => exportId(s, own));
    const living = livingRevisions(revisions, here, retired);
    this.revisions = { revisions: living, retired };
    return revisions.length - living.length;
  }

  private fold(count: number, scope: FoldScope, before?: number): number {
    const step = foldOldest(this.retained(), count, scope, before);
    this.keep(step.retained);
    return step.folded;
  }

  private retained(): Retained {
    const { stored, daily, corrections, revisions } = this;
    return { stored, daily, corrections, ...revisions };
  }

  private keep(retained: Retained): void {
    this.stored = retained.stored;
    this.daily = retained.daily;
    this.corrections = retained.corrections;
    this.revisions = { revisions: retained.revisions, retired: retained.retired };
  }

  /** The size of what the history keeps, in bytes. */
  bytes(): number {
    return this.bytesOf(this.retained());
  }

  private bytesOf(retained: Retained): number {
    const text = JSON.stringify([
      this.meta,
      this.raw,
      retained.stored,
      retained.daily,
      retained.corrections,
      this.prefs,
      ...(isEdited(retained) ? [storedRevisions(retained)] : []),
      ...(this.earlier.length > 0 ? [this.earlier] : []),
      ...(this.notes.length > 0 ? [this.notes] : []),
    ]);
    return typeof TextEncoder === "function" ? new TextEncoder().encode(text).length : text.length;
  }

  /** Stores the pause choice, and when it was made. */
  async setPaused(paused: boolean, pausedAt?: number): Promise<void> {
    this.prefs = { ...this.prefs, paused, ...(pausedAt !== undefined && { pausedAt }) };
    await this.persist([KEYS.prefs]);
  }

  /** Stores whose play the statistics show. */
  async setScope(scope: string): Promise<void> {
    this.prefs = { ...this.prefs, scope };
    await this.persist([KEYS.prefs]);
  }

  /**
   * Deletes every event, session, correction and revision, the earlier time, the states and the
   * notes, read or not. Keeps the pause choice, the run counter, the next number and the device id;
   * a game still open goes on from `at`, as played from then.
   */
  purge(at?: number, options: Partial<BuilderOptions> = {}): Promise<void> {
    return this.orAsBefore(async () => {
      this.raw = at === undefined ? [] : this.standing(at, options);
      this.unsaved = false;
      this.stored = [];
      this.daily = [];
      this.corrections = [];
      this.revisions = NO_REVISIONS;
      this.keyed = false;
      this.markedAt = Number.NEGATIVE_INFINITY;
      this.earlier = [];
      [this.notes, this.noted] = [[], false];
      this.owed = [];
      this.meta.overflow = 0;
      this.statusValue = "ok";
      this.meta.schema = SCHEMA_VERSION;
      const values = this.snapshot();
      // One commit: a purge cut halfway opens as the history before it or after it.
      await this.enqueue(async () => {
        this.committed.clear();
        settled(await this.data.transaction(purgeOf(values)));
      });
    });
  }

  /** What goes on after a deletion, under new numbers: the ones it had name what is gone. */
  private standing(at: number, options: Partial<BuilderOptions>): RawEvent[] {
    const { open } = this.built(at, options);
    return standingAt(this.raw, this.liveRun, open, at).map((e) => ({
      ...e,
      seq: this.meta.nextSeq++,
    }));
  }

  /** Writes what is held; settles once every write issued has run. */
  flush(): Promise<void> {
    if (this.unsaved) void this.save().catch(() => undefined);
    return this.writes;
  }

  private persistAll(): Promise<void> {
    return this.persist([...SIX_KEYS, ...this.moreKeys()]);
  }

  /** The keys only some histories have. The revisions' key goes with the earlier time, the states
   *  and the notes too: it says what the history held when they were written. */
  private moreKeys(): HistoryKey[] {
    const totals = this.earlier.length > 0;
    const beside = totals || this.noted;
    return [
      ...(beside || this.hasRevisions() ? [REVISIONS_KEY] : []),
      ...(totals ? [EARLIER_KEY] : []),
      ...(this.noted ? [NOTES_KEY] : []),
    ] as HistoryKey[];
  }

  private hasRevisions(): boolean {
    return this.keyed || isEdited(this.revisions);
  }

  /** The records after a compaction, in one commit; with revisions, the next number too. */
  private persistRecords(): Promise<void> {
    const keys: HistoryKey[] = [KEYS.raw, KEYS.sessions, KEYS.daily, KEYS.corrections];
    const more = this.moreKeys();
    return this.persist(
      more.includes(REVISIONS_KEY) ? [...keys, ...more, KEYS.meta] : [...keys, ...more],
    );
  }

  private beside(): Beside {
    const asOf = Number.isFinite(this.markedAt) ? this.markedAt : undefined;
    return { seen: lastEnd(this.kept()), asOf, next: this.floor > 0 ? this.floor : undefined };
  }

  private snapshot(): Record<string, unknown> {
    return {
      meta: { ...this.meta },
      raw: [...this.raw],
      sessions: [...this.stored],
      daily: [...this.daily],
      corrections: [...this.corrections],
      prefs: { ...this.prefs },
      [REVISIONS_KEY]: storedRevisions(this.revisions, this.beside()),
      [EARLIER_KEY]: this.earlier,
      [NOTES_KEY]: this.notes,
    };
  }

  /** Two keys or fewer are written one by one; more, as one commit, whole or not at all. */
  private persist(asked: readonly HistoryKey[]): Promise<void> {
    if (!this.writable) return this.writes;
    const keys = [...new Set([...asked, ...this.owed])];
    if (keys.includes(KEYS.raw)) this.unsaved = false;
    if (keys.includes(REVISIONS_KEY)) this.keyed = true;
    const values = this.snapshot();
    if (keys.length > 2) return this.enqueue(() => this.commit(keys, values));
    return this.enqueue(async () => {
      for (const key of keys) {
        if (this.closed) return;
        this.committed.delete(key);
        settled(await this.data.writeDocument(datasetOf(key), values[key]));
      }
    });
  }

  // A compaction often leaves the daily totals and the corrections as they were: only what
  // changed since the last commit goes into the next.
  private async commit(keys: readonly HistoryKey[], values: Record<string, unknown>) {
    const texts = keys.map((key) => [key, JSON.stringify(values[key])] as const);
    const changed = texts.filter(([key, text]) => this.committed.get(key) !== text);
    if (changed.length === 0) return;
    const outcome = await this.data.transaction((t) => {
      for (const [key] of changed) t.write(datasetOf(key), values[key]);
    });
    settled(outcome);
    for (const [key, text] of changed) this.committed.set(key, text);
    if (this.owed.every((key) => keys.includes(key))) this.owed = [];
  }

  /** Writes run one after another, in call order; a failed write never blocks the next one. */
  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.writes.then(() => (this.closed ? undefined : task()));
    this.writes = next.catch(() => undefined);
    return next;
  }
}

/** A file's session as this history holds it: one of this device's is its own again, under the id
 *  it had, with no device named. */
function backHome(s: Session, own: string): Session {
  if (s.device !== own) return s;
  const { device: _own, ...rest } = s;
  return { ...rest, id: s.id.slice(own.length + 1) };
}

/** The highest event number in the ids of this device's sessions: the next one stays past it, so
 *  no session recorded later takes the id of one a file brought back. */
function lastNumbered(sessions: readonly Session[]): number {
  return sessions.reduce((last, s) => Math.max(last, s.device ? 0 : numberIn(s.id)), 0);
}

const numberIn = (id: string) => Number(/@(\d{1,12})$/.exec(id)?.[1] ?? 0);

/** One correction a session: the last one made. */
function latest(corrections: readonly Correction[]): Correction[] {
  const byId = new Map<string, Correction>();
  for (const each of corrections)
    if (each.at >= (byId.get(each.sessionId)?.at ?? Number.NEGATIVE_INFINITY))
      byId.set(each.sessionId, each);
  return [...byId.values()];
}

const isEdited = ({ revisions, retired }: Revisions) => revisions.length + retired.size > 0;

/** Marks kept with no word of when they were given stand for whatever session has their number. */
const unstamped = (retired: ReadonlySet<string>) =>
  retired.size > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;

interface Place {
  readonly data: Data;
  readonly kv: KeyValue;
}
