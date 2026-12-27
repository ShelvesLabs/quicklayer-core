import { type Data, DataError, type Outcome, type Transaction } from "@shelveslabs/data";
import {
  buildSessions,
  type BuildReport,
  type BuilderOptions,
  type Session,
} from "../sessions/sessions";
import { isRawEvent, type CaptureSignal, type RawEvent } from "../sessions/events";
import { DEFAULT_BUILDER_OPTIONS } from "../sessions/sessions";
import { DAY, MINUTE } from "../shared/time";
import type { ExportFile } from "./import";
import { type Change, type Matched, type MatchScope, matchFile, matchPlan } from "./match";
import { type ImportPlan, type PlanRefusal, type ReadPlan, readPlan } from "./plan";
import { type ImportPreview, malformedIn, previewOf, restOfFile } from "./preview";
import {
  applyCorrection,
  correctedIds,
  type FoldScope,
  fitQuota,
  foldOldest,
  type Retained,
  rawToKeep,
  unexpired,
  withoutSpare,
} from "./retention";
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
  foldIntoDaily,
  isDailyAggregate,
  type Correction,
  type Meta,
  type Migrations,
  type Prefs,
  type RetentionPolicy,
  type StoreStatus,
  type DailyAggregate,
} from "./records";
import { datasetOf, type HistoryKey, type KeyValue, openHistoryData } from "./storage";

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
}

/** Signals a source may deliver twice; a second copy in the same run with the same wall time is
 *  the same event. Across runs it is not: a restarted edition reads the running game again, dated
 *  by its first start, and that start must reach the builder to continue the session. */
const ONCE: ReadonlySet<string> = new Set(["app.start", "app.stop", "suspend", "resume"]);

function sameEvent(a: RawEvent, signal: CaptureSignal, at: number, run: number): boolean {
  if (a.run !== run || a.kind !== signal.kind || a.at !== at) return false;
  return !("appId" in signal) || ("appId" in a && a.appId === signal.appId);
}

/** Corrections stay within a whole number of minutes, up to the builder's session cap. */
export const MAX_CORRECTION_MS = DEFAULT_BUILDER_OPTIONS.maxSessionMs;

const HISTORY_KEYS = Object.values(KEYS);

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

const hasHistory = (data: Record<string, unknown>) =>
  [KEYS.raw, KEYS.sessions, KEYS.daily].some((key) => data[key] !== undefined);

/** What opening would find: `reset` when the history does not read, `read-only` when newer. */
function statusOf(
  data: Record<string, unknown>,
  meta: Meta | null,
  migrations: Migrations,
): StoreStatus {
  if (!meta) return hasHistory(data) ? "reset" : "ok";
  if (meta.schema > SCHEMA_VERSION) return "read-only";
  return migrates(data, meta, migrations) ? "ok" : "reset";
}

const migrates = (data: Record<string, unknown>, meta: Meta, migrations: Migrations) =>
  meta.schema === SCHEMA_VERSION || migrate(data, meta.schema, migrations) !== null;

const PURGED = [KEYS.raw, KEYS.sessions, KEYS.daily, KEYS.corrections];

/** A purge's changes: the history's records go, the meta and the pause stay. */
function purgeOf(values: Record<string, unknown>) {
  return (t: Transaction) => {
    for (const key of PURGED) t.remove(datasetOf(key));
    for (const key of [KEYS.meta, KEYS.prefs]) t.write(datasetOf(key), values[key]);
  };
}

/**
 * The bounded local history: opens from storage, takes signals, compacts and merges. Every change that spans several keys is one commit.
 */
export class HistoryStore {
  private meta: Meta;
  private raw: RawEvent[] = [];
  private stored: Session[] = [];
  private daily: DailyAggregate[] = [];
  private corrections: Correction[] = [];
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
    if (meta.schema > SCHEMA_VERSION)
      return HistoryStore.fromData(place, policy, "read-only", data, meta);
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
    await store.persistAll();
    return store;
  }

  private static async current(
    place: Place,
    policy: RetentionPolicy,
    data: Record<string, unknown>,
    meta: Meta,
  ): Promise<HistoryStore> {
    const store = HistoryStore.fromData(place, policy, "ok", data, meta);
    // Ids stored as decimal text are read as numbers and written back as numbers.
    if (store.upgradedAppIds > 0) await store.persistAll();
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
    store.meta.schema = SCHEMA_VERSION;
    await store.persistAll();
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
    store.prefs = readPrefs(data[KEYS.prefs]);
    const maxSeq = store.raw.reduce((m, e) => Math.max(m, e.seq), lastNumbered(store.stored));
    store.meta.nextSeq = Math.max(store.meta.nextSeq, maxSeq + 1);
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
    if (this.raw.length > this.policy.maxRawEvents) this.trimRaw();
    return event;
  }

  /** A full log lets go of what changes no session first, and only then of its oldest events. */
  private trimRaw(): void {
    this.raw = withoutSpare(this.raw);
    const excess = this.raw.length - this.policy.maxRawEvents;
    if (excess <= 0) return;
    this.raw.splice(0, excess);
    this.meta.overflow += excess;
  }

  /** The history at `now`. Records past the retention that no compaction has folded yet are
   *  folded here too, so a total never drops them in between. */
  view(now: number, options: Partial<BuilderOptions> = {}, tzOffsetMin = 0): HistoryView {
    const built = buildSessions(this.raw, now, options, this.liveRun);
    const horizon = now - this.policy.retentionDays * DAY;
    const byId = new Map(this.corrections.map((c) => [c.sessionId, c]));
    const all = mergeSessions(this.stored, built.sessions).map((s) =>
      applyCorrection(s, byId.get(s.id)),
    );
    const past = all.filter((s) => s.end < horizon);
    const daily =
      past.length === 0
        ? this.daily
        : foldIntoDaily(this.daily, past, this.meta.device, tzOffsetMin, correctedIds(past));
    return {
      sessions: all.filter((s) => s.end >= horizon),
      open: built.open,
      daily: daily.filter((d) => d.end >= now - this.policy.aggregateDays * DAY),
      report: built.report,
      device: this.meta.device,
    };
  }

  /** Sets a closed session's active time; false for an open or unknown session or a bad time. */
  async correct(
    sessionId: string,
    activeMs: number,
    now: number,
    options: Partial<BuilderOptions> = {},
  ): Promise<boolean> {
    const valid =
      Number.isInteger(activeMs / MINUTE) && activeMs >= MINUTE && activeMs <= MAX_CORRECTION_MS;
    if (!valid || !this.writable) return false;
    if (!this.view(now, options).sessions.some((s) => s.id === sessionId)) return false;
    this.corrections = [
      ...this.corrections.filter((c) => c.sessionId !== sessionId),
      { sessionId, activeMs, at: now },
    ];
    await this.persist([KEYS.corrections]);
    return true;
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
      this.settle(now, options, tzOffsetMin);
      const matched = this.matchedFile(file, now, options, tzOffsetMin);
      return this.take(matched, file.malformed, now, options, tzOffsetMin);
    });
  }

  /** What `merge` would do with a file, changing nothing. */
  previewFile(
    file: ExportFile,
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): ImportPreview {
    return previewOf(this.matchedFile(file, now, options, tzOffsetMin), restOfFile(file));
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
    const malformed = malformedIn(found.read.leftOut);
    return this.orAsBefore(() => this.take(found.matched, malformed, now, options, tzOffsetMin));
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
    const { nextSeq: next, schema, overflow } = this.meta;
    try {
      return await run();
    } catch (error) {
      this.raw = [...raw, ...this.raw.filter((e) => e.seq >= next && !raw.includes(e))];
      this.keep(retained);
      this.statusValue = status;
      Object.assign(this.meta, { schema, overflow });
      // The write may have reached the storage in part: the next one leaves nothing out.
      this.committed.clear();
      void this.persistAll().catch(() => undefined);
      throw error;
    }
  }

  /** Makes a matched import's change and writes it, with the compaction that follows, at once. */
  private async take(
    { change, added, doubtful, displaced, unsure }: Matched,
    malformed: number,
    now: number,
    options: Partial<BuilderOptions>,
    tzOffsetMin: number,
  ): Promise<MergeReport> {
    this.keep(this.changed(change, now));
    this.meta.nextSeq = Math.max(this.meta.nextSeq, lastNumbered(this.stored) + 1);
    await this.compact(now, options, tzOffsetMin);
    const inDoubt = doubtful.sessions.length + doubtful.daily.length + displaced + unsure;
    return {
      sessions: added.sessions.length,
      daily: added.daily.length,
      malformed,
      ...(inDoubt > 0 && { doubtful: inDoubt }),
    };
  }

  /** Whether the history holds this change too, folded as the retention asks: an import never
   *  takes the room of what was recorded here, in bytes or in sessions kept whole. */
  private fits(change: Change, now: number, tzOffsetMin: number): boolean {
    if (change.sessions.length + change.daily.length === 0) return true;
    const joined = this.changed(change, now);
    const scope = { rebuilt: new Set<string>(), device: this.meta.device, tzOffsetMin };
    const horizon = now - this.policy.retentionDays * DAY;
    const { retained } = foldOldest(joined, joined.stored.length, scope, horizon);
    return (
      retained.stored.length <= this.policy.maxSessions &&
      this.bytesOf(retained) <= this.policy.quotaBytes
    );
  }

  /** The records after an import's change, the time the user set on its sessions included. */
  private changed({ sessions, daily, dropped, aside }: Change, now: number): Retained {
    const own = this.meta.device;
    const taken = sessions.map((s) => ({ ...s, session: backHome(s.session, own) }));
    const corrections = taken.flatMap(({ session, correctedMs, correctedAt = now }) =>
      correctedMs === undefined
        ? []
        : [{ sessionId: session.id, activeMs: correctedMs, at: correctedAt }],
    );
    const staying = this.daily.filter((d) => !dropped.has(dailyKey(d)));
    const days = new Map([...staying, ...daily].map((d) => [dailyKey(d), d]));
    return {
      stored: mergeSessions(
        this.stored.filter((s) => !aside.has(s.id)),
        taken.map((s) => s.session),
      ),
      daily: [...days.values()].sort(
        (a, b) => a.start - b.start || dailyKey(a).localeCompare(dailyKey(b)),
      ),
      corrections: latest([...this.corrections, ...corrections]),
    };
  }

  /** Finalizes old sessions, drops raw events nobody needs and applies the retention. */
  async compact(
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): Promise<CompactReport> {
    const report = this.settle(now, options, tzOffsetMin);
    if (this.writable) await this.persist([KEYS.raw, KEYS.sessions, KEYS.daily, KEYS.corrections]);
    return report;
  }

  /** A compaction in memory: whoever calls it writes it. */
  private settle(
    now: number,
    options: Partial<BuilderOptions>,
    tzOffsetMin: number,
  ): CompactReport {
    const built = buildSessions(this.raw, now, options, this.liveRun);
    const cutoff = now - this.policy.rawKeepMs;
    const final = built.sessions.filter((s) => s.end < cutoff);
    const rawBefore = this.raw.length;
    this.raw = rawToKeep(this.raw, {
      built,
      cutoff,
      finalIds: new Set(final.map((s) => s.id)),
      nextSeq: this.meta.nextSeq,
    });
    this.stored = mergeSessions(this.stored, final);
    const live = buildSessions(this.raw, now, options, this.liveRun);
    const scope: FoldScope = {
      rebuilt: new Set(live.sessions.map((s) => s.id)),
      device: this.meta.device,
      tzOffsetMin,
    };
    // Past the retention the detail goes and the daily totals stay.
    const retired = this.fold(this.stored.length, scope, now - this.policy.retentionDays * DAY);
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
    const known = new Set([...this.stored, ...live.sessions].map((s) => s.id));
    this.corrections = this.corrections.filter((c) => known.has(c.sessionId));
    return {
      ...built.report,
      finalized: final.length,
      expired,
      rawDropped: rawBefore - this.raw.length,
      folded: retired + capped + quota.folded,
      quotaDeleted: quota.deleted,
      bytes: this.bytes(),
    };
  }

  private fold(count: number, scope: FoldScope, before?: number): number {
    const step = foldOldest(this.retained(), count, scope, before);
    this.keep(step.retained);
    return step.folded;
  }

  private retained(): Retained {
    return { stored: this.stored, daily: this.daily, corrections: this.corrections };
  }

  private keep(retained: Retained): void {
    this.stored = retained.stored;
    this.daily = retained.daily;
    this.corrections = retained.corrections;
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
    ]);
    return typeof TextEncoder === "function" ? new TextEncoder().encode(text).length : text.length;
  }

  /** Stores the pause choice. */
  async setPaused(paused: boolean): Promise<void> {
    this.prefs = { ...this.prefs, paused };
    await this.persist([KEYS.prefs]);
  }

  /** Stores whose play the statistics show. */
  async setScope(scope: string): Promise<void> {
    this.prefs = { ...this.prefs, scope };
    await this.persist([KEYS.prefs]);
  }

  /** Deletes every event, session and correction. Keeps the pause choice, the run counter and the device id. */
  purge(): Promise<void> {
    return this.orAsBefore(async () => {
      this.raw = [];
      this.unsaved = false;
      this.stored = [];
      this.daily = [];
      this.corrections = [];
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

  /** Writes what is held; settles once every write issued has run. */
  flush(): Promise<void> {
    if (this.unsaved) void this.save().catch(() => undefined);
    return this.writes;
  }

  private persistAll(): Promise<void> {
    return this.persist(Object.values(KEYS));
  }

  private snapshot(): Record<string, unknown> {
    return {
      meta: { ...this.meta },
      raw: [...this.raw],
      sessions: [...this.stored],
      daily: [...this.daily],
      corrections: [...this.corrections],
      prefs: { ...this.prefs },
    };
  }

  /** Two keys or fewer are written one by one; more, as one commit, whole or not at all. */
  private persist(keys: readonly HistoryKey[]): Promise<void> {
    if (!this.writable) return this.writes;
    if (keys.includes(KEYS.raw)) this.unsaved = false;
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

interface Place {
  readonly data: Data;
  readonly kv: KeyValue;
}
