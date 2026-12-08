import {
  buildSessions,
  type BuildReport,
  type BuildResult,
  type BuilderOptions,
  type Session,
} from "../sessions/sessions";
import { isRawEvent, type CaptureSignal, type RawEvent } from "../sessions/events";
import { DEFAULT_BUILDER_OPTIONS } from "../sessions/sessions";
import { DAY, dayIndex, MINUTE } from "../shared/time";
import type { ExportFile, ImportedSession } from "./import";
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

// Bounded local history: raw events kept only as long as recovery needs them, finished sessions
// compacted into records and dropped after the retention.

export interface OpenOptions {
  readonly policy?: Partial<RetentionPolicy>;
  /** Steps added to (or replacing) the built-in ones. */
  readonly migrations?: Migrations;
  readonly newDeviceId?: () => string;
}

export interface CompactReport extends BuildReport {
  readonly finalized: number;
  readonly expired: number;
  readonly rawDropped: number;
  readonly folded: number;
  readonly quotaDeleted: number;
  readonly bytes: number;
}

export interface MergeReport {
  readonly sessions: number;
  readonly daily: number;
  readonly malformed: number;
}

export interface HistoryView {
  /** Finished sessions (compacted and rebuilt), oldest first, no duplicates. */
  readonly sessions: Session[];
  readonly open: Session[];
  readonly daily: DailyAggregate[];
  readonly report: BuildReport;
  readonly device: string;
}

/** Signals a source may deliver twice; a second copy in the same run with the same wall time is
 *  the same event. Across runs it is not: a restarted plugin reads the running game again, dated
 *  by its first start, and that start must reach the builder to continue the session. */
const ONCE: ReadonlySet<string> = new Set(["app.start", "app.stop", "suspend", "resume"]);

function sameEvent(a: RawEvent, signal: CaptureSignal, at: number, run: number): boolean {
  if (a.run !== run || a.kind !== signal.kind || a.at !== at) return false;
  return !("appId" in signal) || ("appId" in a && a.appId === signal.appId);
}

const correctedIds = (sessions: readonly Session[]) =>
  new Set(sessions.filter((s) => s.corrected).map((s) => s.id));

function applyCorrection(s: Session, c: Correction | undefined): Session {
  if (!c) return s;
  return {
    ...s,
    activeMs: c.activeMs,
    uncertainMs: 0,
    corrected: { observedMs: s.activeMs, at: c.at },
  };
}

/** Corrections stay within a whole number of minutes, up to the builder's session cap. */
export const MAX_CORRECTION_MS = DEFAULT_BUILDER_OPTIONS.maxSessionMs;

async function loadAll(kv: KeyValue): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const key of Object.values(KEYS)) out[key] = await kv.get(key);
  return out;
}

export class HistoryStore {
  private meta: Meta;
  private raw: RawEvent[] = [];
  private stored: Session[] = [];
  private daily: DailyAggregate[] = [];
  private corrections: Correction[] = [];
  private prefs: Prefs = { paused: false };
  private writes: Promise<void> = Promise.resolve();
  private policy: RetentionPolicy;
  private liveRun: number | null = null;
  // Set by closeRun: the edition's storage ends with its teardown, so nothing is written after it.
  private closed = false;
  /** Stored entries whose app id was decimal text, read as a number on opening. */
  private upgradedAppIds = 0;

  private constructor(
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
    const data = await loadAll(kv);
    const meta = readMeta(data[KEYS.meta], options.newDeviceId);
    if (!meta) return HistoryStore.fresh(kv, policy, data, options.newDeviceId ?? newDeviceId);
    if (meta.schema > SCHEMA_VERSION)
      return HistoryStore.fromData(kv, policy, "read-only", data, meta);
    if (meta.schema < SCHEMA_VERSION)
      return HistoryStore.upgrade(kv, policy, data, meta, {
        ...MIGRATIONS,
        ...options.migrations,
      });
    return HistoryStore.current(kv, policy, data, meta);
  }

  /** No readable meta: an empty history, or a reset when there was data. */
  private static async fresh(
    kv: KeyValue,
    policy: RetentionPolicy,
    data: Record<string, unknown>,
    makeDevice: () => string,
  ): Promise<HistoryStore> {
    const empty = [KEYS.raw, KEYS.sessions, KEYS.daily].every((key) => data[key] === undefined);
    const store = new HistoryStore(kv, policy, empty ? "ok" : "reset", makeDevice());
    store.prefs = readPrefs(data[KEYS.prefs]);
    await store.persistAll();
    return store;
  }

  private static async current(
    kv: KeyValue,
    policy: RetentionPolicy,
    data: Record<string, unknown>,
    meta: Meta,
  ): Promise<HistoryStore> {
    const store = HistoryStore.fromData(kv, policy, "ok", data, meta);
    // Ids stored as decimal text are read as numbers and written back as numbers.
    if (store.upgradedAppIds > 0) await store.persistAll();
    return store;
  }

  /** An older schema: the registered steps in order, or a reset when one is missing. */
  private static async upgrade(
    kv: KeyValue,
    policy: RetentionPolicy,
    data: Record<string, unknown>,
    meta: Meta,
    migrations: Migrations,
  ): Promise<HistoryStore> {
    const migrated = migrate(data, meta.schema, migrations);
    const migratedMeta = migrated && readMeta(migrated[KEYS.meta], () => meta.device);
    const store = migrated
      ? HistoryStore.fromData(kv, policy, "ok", migrated, migratedMeta ?? meta)
      : new HistoryStore(kv, policy, "reset", meta.device);
    // A reset keeps the user's pause, as the reset without meta and the purge do.
    if (!migrated) store.prefs = readPrefs(data[KEYS.prefs]);
    store.meta.schema = SCHEMA_VERSION;
    await store.persistAll();
    return store;
  }

  private static fromData(
    kv: KeyValue,
    policy: RetentionPolicy,
    status: StoreStatus,
    data: Record<string, unknown>,
    meta: Meta,
  ): HistoryStore {
    const store = new HistoryStore(kv, policy, status, meta.device);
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
    const maxSeq = store.raw.reduce((m, e) => Math.max(m, e.seq), 0);
    store.meta.nextSeq = Math.max(store.meta.nextSeq, maxSeq + 1);
    return store;
  }

  get status(): StoreStatus {
    return this.statusValue;
  }

  get paused(): boolean {
    return this.prefs.paused;
  }

  get writable(): boolean {
    return this.statusValue !== "read-only";
  }

  get currentRun(): number | null {
    return this.liveRun;
  }

  /** Wall time of the newest raw event, or null with none. */
  get lastAt(): number | null {
    return this.raw.length > 0 ? this.raw[this.raw.length - 1].at : null;
  }

  get rawCount(): number {
    return this.raw.length;
  }

  get overflow(): number {
    return this.meta.overflow;
  }

  get device(): string {
    return this.meta.device;
  }

  setPolicy(policy: Partial<RetentionPolicy>): void {
    this.policy = { ...this.policy, ...policy };
  }

  /** Starts a new capture run (one per plugin boot). */
  async startRun(): Promise<number> {
    this.meta.run += 1;
    this.liveRun = this.meta.run;
    await this.persist([KEYS.meta]);
    return this.liveRun;
  }

  /** Stamps and stores one signal. Returns null when paused, read-only or no run is active. */
  async append(signal: CaptureSignal, at: number, mono: number): Promise<RawEvent | null> {
    if (this.closed || this.prefs.paused || !this.writable || this.liveRun === null) return null;
    const run = this.liveRun;
    if (ONCE.has(signal.kind) && this.raw.some((e) => sameEvent(e, signal, at, run))) return null;
    const event = this.stamp(signal, at, mono);
    await this.persist([KEYS.raw, KEYS.meta]);
    return event;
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
    const excess = this.raw.length - this.policy.maxRawEvents;
    if (excess > 0) {
      this.raw.splice(0, excess);
      this.meta.overflow += excess;
    }
    return event;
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
    await this.compact(now, options, tzOffsetMin);
    const { sessions, daily } = this.missing(file, now, options, tzOffsetMin);
    const report = { sessions: sessions.length, daily: daily.length, malformed: file.malformed };
    if (sessions.length + daily.length === 0) return report;
    this.adopt(sessions, daily, now);
    await this.compact(now, options, tzOffsetMin);
    return report;
  }

  /** The entries of a file this history lacks, by their export ids and their days. */
  private missing(
    file: ExportFile,
    now: number,
    options: Partial<BuilderOptions>,
    tzOffsetMin: number,
  ): Pick<ExportFile, "sessions" | "daily"> {
    const own = this.meta.device;
    const built = buildSessions(this.raw, now, options, this.liveRun);
    const held = [...this.stored, ...built.sessions, ...built.open];
    const ids = new Set(held.map((s) => exportId(s, own)));
    const dayOf = (s: Session) => sessionDay(s, own, tzOffsetMin);
    const heldDays = new Set(held.map(dayOf));
    const days = new Map(this.daily.map((d) => [dailyKey(d), d]));
    const oldest = now - this.policy.aggregateDays * DAY;
    // A session whose day is already an aggregate was folded into it.
    const newSession = (s: Session) => !ids.has(s.id) && !days.has(dayOf(s));
    const newDay = (d: DailyAggregate) =>
      !heldDays.has(dailyKey(d)) && d.sessions > (days.get(dailyKey(d))?.sessions ?? 0);
    return {
      sessions: file.sessions.filter(({ session }) => session.end >= oldest && newSession(session)),
      daily: file.daily.filter((d) => d.end >= oldest && newDay(d)),
    };
  }

  /** Takes in a file's missing entries, the time the user set on its sessions included. */
  private adopt(
    sessions: readonly ImportedSession[],
    daily: readonly DailyAggregate[],
    now: number,
  ): void {
    this.stored = mergeSessions(
      this.stored,
      sessions.map((s) => s.session),
    );
    for (const { session, correctedMs } of sessions)
      if (correctedMs !== undefined)
        this.corrections.push({ sessionId: session.id, activeMs: correctedMs, at: now });
    const days = new Map(this.daily.map((d) => [dailyKey(d), d]));
    for (const d of daily) days.set(dailyKey(d), d);
    this.daily = [...days.values()].sort(
      (a, b) => a.start - b.start || dailyKey(a).localeCompare(dailyKey(b)),
    );
  }

  /** Finalizes old sessions, drops raw events nobody needs and applies the retention. */
  async compact(
    now: number,
    options: Partial<BuilderOptions> = {},
    tzOffsetMin = 0,
  ): Promise<CompactReport> {
    const built = buildSessions(this.raw, now, options, this.liveRun);
    const cutoff = now - this.policy.rawKeepMs;
    const final = built.sessions.filter((s) => s.end < cutoff);
    const keepFrom = this.keepFromSeq(built, cutoff, new Set(final.map((s) => s.id)));
    const rawBefore = this.raw.length;
    const oldest = now - this.policy.rawMaxAgeMs;
    const state = this.stateEventsBefore(keepFrom);
    this.raw = this.raw.filter((e) => (e.seq >= keepFrom || state.has(e.seq)) && e.at >= oldest);
    this.stored = mergeSessions(this.stored, final);
    // Sessions still rebuilt from raw events are never folded: they would be counted twice.
    const live = buildSessions(this.raw, now, options, this.liveRun);
    const rebuilt = new Set(live.sessions.map((s) => s.id));
    // Past the retention the detail goes and the daily totals stay.
    const retired = this.fold(
      this.stored.length,
      rebuilt,
      tzOffsetMin,
      now - this.policy.retentionDays * DAY,
    );
    const capped = this.fold(this.stored.length - this.policy.maxSessions, rebuilt, tzOffsetMin);
    const dailyBefore = this.daily.length;
    this.daily = this.daily.filter((d) => d.end >= now - this.policy.aggregateDays * DAY);
    const expired = dailyBefore - this.daily.length;
    const quota = this.enforceQuota(now, rebuilt, tzOffsetMin);
    const known = new Set([...this.stored, ...live.sessions].map((s) => s.id));
    this.corrections = this.corrections.filter((c) => known.has(c.sessionId));
    if (this.writable) await this.persist([KEYS.raw, KEYS.sessions, KEYS.daily, KEYS.corrections]);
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

  /** Folds up to `count` of the oldest foldable sessions (or all with `end < before`) into daily aggregates. */
  private fold(
    count: number,
    rebuilt: ReadonlySet<string>,
    tzOffsetMin: number,
    before = Number.POSITIVE_INFINITY,
  ): number {
    if (count <= 0) return 0;
    const candidates = this.stored
      .filter((s) => !rebuilt.has(s.id) && s.end < before)
      .slice(0, count);
    if (candidates.length === 0) return 0;
    const ids = new Set(candidates.map((s) => s.id));
    const byId = new Map(this.corrections.map((c) => [c.sessionId, c]));
    const folded = candidates.map((s) => applyCorrection(s, byId.get(s.id)));
    this.daily = foldIntoDaily(
      this.daily,
      folded,
      this.meta.device,
      tzOffsetMin,
      correctedIds(folded),
    );
    this.corrections = this.corrections.filter((c) => !ids.has(c.sessionId));
    this.stored = this.stored.filter((s) => !ids.has(s.id));
    return candidates.length;
  }

  /** Over the quota: fold sessions older than a week, then two days, then all; only then delete the oldest aggregates. */
  private enforceQuota(
    now: number,
    rebuilt: ReadonlySet<string>,
    tzOffsetMin: number,
  ): { folded: number; deleted: number } {
    let folded = 0;
    for (const age of [7 * DAY, 2 * DAY, 0]) {
      if (this.bytes() <= this.policy.quotaBytes) break;
      folded += this.fold(this.stored.length, rebuilt, tzOffsetMin, now - age);
    }
    let deleted = 0;
    while (this.daily.length > 0 && this.bytes() > this.policy.quotaBytes) {
      const drop = Math.max(1, Math.ceil(this.daily.length / 10));
      this.daily = [...this.daily].sort((a, b) => a.end - b.end).slice(drop);
      deleted += drop;
    }
    return { folded, deleted };
  }

  bytes(): number {
    const text = JSON.stringify([
      this.meta,
      this.raw,
      this.stored,
      this.daily,
      this.corrections,
      this.prefs,
    ]);
    return typeof TextEncoder === "function" ? new TextEncoder().encode(text).length : text.length;
  }

  /**
   * First raw event still needed: the start of any session in progress or recent, moved back
   * so the cut never falls inside a session (a cut there would make its later events look new).
   */
  private keepFromSeq(built: BuildResult, cutoff: number, finalIds: ReadonlySet<string>): number {
    const recent = this.raw.find((e) => e.at >= cutoff)?.seq ?? Number.POSITIVE_INFINITY;
    const keep = [...built.sessions, ...built.open]
      .filter((s) => !finalIds.has(s.id))
      .reduce((first, s) => Math.min(first, s.originSeq), recent);
    if (keep === Number.POSITIVE_INFINITY) return this.meta.nextSeq;
    return outsideSpans(keep, built.spans);
  }

  /** The last idle, focus and account events before `seq` in the same run: kept so rebuilt sessions start in the same state. */
  private stateEventsBefore(seq: number): Set<number> {
    const first = this.raw.find((e) => e.seq >= seq);
    if (!first) return new Set();
    const latest = new Map<string, number>();
    for (const e of this.raw)
      if (e.seq < seq && e.run === first.run && STATE_KINDS.has(e.kind)) latest.set(e.kind, e.seq);
    return new Set(latest.values());
  }

  async setPaused(paused: boolean): Promise<void> {
    this.prefs = { paused };
    await this.persist([KEYS.prefs]);
  }

  /** Deletes every event, session and correction. Keeps the pause choice, the run counter and the device id. */
  async purge(): Promise<void> {
    this.raw = [];
    this.stored = [];
    this.daily = [];
    this.corrections = [];
    this.meta.overflow = 0;
    this.statusValue = "ok";
    this.meta.schema = SCHEMA_VERSION;
    await this.enqueue(async () => {
      await this.kv.remove(KEYS.raw);
      await this.kv.remove(KEYS.sessions);
      await this.kv.remove(KEYS.daily);
      await this.kv.remove(KEYS.corrections);
    });
    await this.persist([KEYS.meta, KEYS.prefs]);
  }

  flush(): Promise<void> {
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

  private persist(keys: readonly string[]): Promise<void> {
    if (!this.writable) return this.writes;
    const values = this.snapshot();
    return this.enqueue(async () => {
      for (const key of keys) {
        if (this.closed) return;
        await this.kv.set(key, values[key]);
      }
    });
  }

  /** Writes run one after another, in call order; a failed write never blocks the next one. */
  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.writes.then(() => (this.closed ? undefined : task()));
    this.writes = next.catch(() => undefined);
    return next;
  }
}

/** The kinds that set the state sessions accrue in: kept before a cut so it starts the same. */
const STATE_KINDS: ReadonlySet<string> = new Set(["idle", "focus", "account"]);

/** How an export names a session: an imported one by its own id, this device's under its id. */
const exportId = (s: Session, own: string) => (s.device ? s.id : `${own}/${s.id}`);

function sessionDay(s: Session, own: string, tzOffsetMin: number): string {
  const day = dayIndex(s.start, tzOffsetMin);
  return dailyKey({ appId: s.appId, day, account: s.account, device: s.device ?? own });
}

const spanAround = (at: number, spans: BuildResult["spans"]) =>
  spans.find(([origin, last]) => origin < at && at <= last);

/** Moves the cut back to a session's first event until no session has it inside. The order of
 *  the moves does not matter: no move can jump over a point no session holds. */
function outsideSpans(keep: number, spans: BuildResult["spans"]): number {
  let at = keep;
  for (let inside = spanAround(at, spans); inside; inside = spanAround(at, spans)) at = inside[0];
  return at;
}

/** The slice of a key-value store the history needs; each edition's storage fits behind an adapter. */
export interface KeyValue {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}
