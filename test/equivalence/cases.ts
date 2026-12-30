// The recorded inputs of every public function of the domain and what each one gives back. The
// same cases run against the code the package came from and against the package; `record` takes
// the functions as an argument so neither side changes them.
import type * as Core from "../../src/index";
import type * as Testing from "../../src/testing/index";

type Pick2<T, K extends keyof T> = { readonly [P in K]: T[P] };

export type Api = Pick2<
  typeof Core,
  | "isAppId"
  | "isHexId"
  | "isCaptureSignal"
  | "isRawEvent"
  | "dayIndex"
  | "clamp"
  | "normalizeTimes"
  | "buildSessions"
  | "overlapMs"
  | "totalActiveMs"
  | "storedAppId"
  | "withNumericAppId"
  | "isSession"
  | "isCorrection"
  | "isDailyAggregate"
  | "readMeta"
  | "readPrefs"
  | "mergeSessions"
  | "migrate"
  | "MIGRATIONS"
  | "dailyKey"
  | "continues"
  | "foldIntoDaily"
  | "exportHistory"
  | "readExport"
  | "HistoryStore"
  | "memoryKeyValue"
  | "aggregate"
  | "scoreParts"
  | "score"
  | "cardType"
  | "evidenceFor"
  | "rank"
  | "DEFAULT_RANKER_OPTIONS"
  | "formatDuration"
  | "describe"
  | "explain"
  | "currentSession"
  | "emptySummary"
  | "summarize"
  | "gameDetail"
  | "createEngine"
  | "engineSettings"
  | "parseTag"
  | "resolveLocale"
  | "fill"
  | "selectForm"
> &
  Pick2<
    typeof Testing,
    "SCENARIOS" | "seedHistory" | "createSyntheticSource" | "manualTime" | "stream" | "T0"
  > & {
    /** The reasons' translators: English and Brazilian Portuguese. */
    readonly reasons: {
      readonly en: Core.Translate<Core.ReasonKey>;
      readonly pt: Core.Translate<Core.ReasonKey>;
    };
    /** An i18n over the shipped catalogs, following `source`. */
    readonly i18n: (source: Core.LocaleSource) => Core.I18n<Core.ReasonKey>;
  };

type Translate = Core.Translate<Core.ReasonKey>;

export const DEVICE = "0123456789abcdef0123456789abcdef";
export const OTHER_DEVICE = "fedcba9876543210fedcba9876543210";
const ACCOUNT = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Time zone offsets with `Date#getTimezoneOffset` meaning: UTC, Brasília, India. */
const ZONES = [0, 180, -330];
const PERIODS = ["today", "week", "month", "quarter"] as const;
const SEEDS = [1, 2, 3, 5, 8, 13, 21, 34, 55, 60];

/** JSON with the numbers JSON has no text for, so the fixtures tell them apart. */
export function canonical(value: unknown): string {
  return `${JSON.stringify(value, (_key, v) => (typeof v === "number" ? fixed(v) : v), 2)}\n`;
}

// Fractions to 12 digits: the math libraries of different machines disagree on the last bits of a power.
function fixed(n: number): number | string {
  if (!Number.isFinite(n)) return `${n}`;
  return Number.isInteger(n) ? n : Number(n.toPrecision(12));
}

async function flush(): Promise<void> {
  for (let i = 0; i < 500; i++) await Promise.resolve();
}

const VALUES: readonly unknown[] = [
  undefined,
  null,
  0,
  1,
  -1,
  1.5,
  0xffff_ffff,
  0x1_0000_0000,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  "",
  "910001",
  "0910001",
  "12345678901",
  "abc",
  DEVICE,
  DEVICE.toUpperCase(),
  [],
  {},
  { appId: "910001" },
  { appId: "x" },
  { appId: 7 },
];

const SIGNALS: readonly unknown[] = [
  { kind: "app.start", appId: 1 },
  { kind: "app.start", appId: 1, name: "A", snapshot: true },
  { kind: "app.start", appId: 0 },
  { kind: "app.start", appId: 1, name: 3 },
  { kind: "app.stop", appId: 4241608999 },
  { kind: "focus", state: "background" },
  { kind: "focus", state: "away" },
  { kind: "idle", state: "idle" },
  { kind: "idle", state: "busy" },
  { kind: "suspend" },
  { kind: "resume", uncertain: true },
  { kind: "resume", uncertain: "yes" },
  { kind: "clock.jump", deltaMs: 5000 },
  { kind: "clock.jump", deltaMs: "5" },
  { kind: "checkpoint" },
  { kind: "run.stop" },
  { kind: "battery", level: 50, charging: false },
  { kind: "battery", level: 101, charging: false },
  { kind: "battery", level: 50, charging: 1 },
  { kind: "account", id: null },
  { kind: "account", id: DEVICE },
  { kind: "account", id: "nope" },
  { kind: "dance" },
  null,
  "app.start",
];

function checksOfSignals(api: Api) {
  const stamped = SIGNALS.map((s) =>
    s && typeof s === "object" ? { ...s, seq: 1, run: 1, at: 2, mono: 3 } : s,
  );
  return {
    signal: SIGNALS.map((s) => api.isCaptureSignal(s)),
    raw: stamped.map((s) => api.isRawEvent(s)),
    rawWithoutStamp: SIGNALS.map((s) => api.isRawEvent(s)),
    appId: VALUES.map((v) => api.isAppId(v)),
    hexId: VALUES.map((v) => api.isHexId(v)),
  };
}

function checksOfTime(api: Api) {
  const instants = [0, -1, api.T0, api.T0 + 11 * HOUR + 59 * MINUTE, api.T0 - 12 * HOUR, 1e15];
  return {
    dayIndex: instants.flatMap((ms) => ZONES.map((tz) => api.dayIndex(ms, tz))),
    clamp: [
      [5, 0, 10],
      [-5, 0, 10],
      [50, 0, 10],
      [Number.NaN, 0, 1],
    ].map(([v, a, b]) => api.clamp(v, a, b)),
  };
}

const SESSION_LIKE: readonly unknown[] = [
  { id: "1@1", appId: 1, start: 0, end: 1, activeMs: 1, flags: {} },
  { id: "1@1", appId: 1, start: 0, end: 1, activeMs: 1, flags: {}, account: DEVICE },
  { id: "1@1", appId: 1, start: 0, end: 1, activeMs: 1, flags: {}, account: "x" },
  { id: "1@1", appId: 1, start: 0, end: 1, activeMs: 1, flags: {}, device: DEVICE },
  { id: "1@1", appId: 1, start: 0, end: 1, activeMs: 1 },
  { id: 1, appId: 1, start: 0, end: 1, activeMs: 1, flags: {} },
  { sessionId: "a", activeMs: 1, at: 2 },
  { sessionId: "a", activeMs: "1", at: 2 },
  { appId: 1, day: 3, device: DEVICE, start: 0, end: 1, sessions: 1, activeMs: 1 },
  { appId: 1, day: 3.5, device: DEVICE, start: 0, end: 1, sessions: 1, activeMs: 1 },
  { appId: 1, day: 3, start: 0, end: 1, sessions: 1, activeMs: 1 },
  { appId: 1, day: 3, device: DEVICE, account: "x", start: 0, end: 1, sessions: 1, activeMs: 1 },
  ...VALUES,
];

const META_LIKE: readonly unknown[] = [
  { schema: 2 },
  { schema: 2, nextSeq: 9, run: 3, overflow: 1, device: DEVICE },
  { schema: 2, nextSeq: "9", run: Number.NaN, device: "x" },
  { schema: "2" },
  { paused: true },
  { paused: "true" },
  ...VALUES,
];

const LEGACY_DAILY = {
  meta: { schema: 1 },
  daily: [
    { id: "910003@d20400", appId: 910003, start: 0, end: 1, sessions: 2, activeMs: 3 },
    { id: "910003@dx", appId: 910003 },
    { id: 4 },
    "y",
  ],
};

function checksOfRecords(api: Api) {
  return {
    storedAppId: VALUES.map((v) => api.storedAppId(v)),
    withNumericAppId: VALUES.map((v) => api.withNumericAppId(v)),
    isSession: SESSION_LIKE.map((v) => api.isSession(v)),
    isCorrection: SESSION_LIKE.map((v) => api.isCorrection(v)),
    isDailyAggregate: SESSION_LIKE.map((v) => api.isDailyAggregate(v)),
    readMeta: META_LIKE.map((v) => api.readMeta(v, () => OTHER_DEVICE)),
    readPrefs: META_LIKE.map((v) => api.readPrefs(v)),
    migrate: [
      api.migrate(LEGACY_DAILY, 1, api.MIGRATIONS),
      api.migrate({ daily: "none" }, 1, api.MIGRATIONS),
      api.migrate(LEGACY_DAILY, 0, api.MIGRATIONS),
      api.migrate(LEGACY_DAILY, 2, api.MIGRATIONS),
    ],
    dailyKey: [
      api.dailyKey({ appId: 1, day: 2, device: DEVICE }),
      api.dailyKey({ appId: 1, day: -2, device: DEVICE, account: ACCOUNT }),
    ],
  };
}

const SETTINGS: readonly Record<string, unknown>[] = [
  {},
  { retentionDays: 7, minSessionMinutes: 10, showCurrentSession: false },
  { retentionDays: "90", minSessionMinutes: " ", showCurrentSession: "no" },
  { retentionDays: Number.NaN, minSessionMinutes: null, showCurrentSession: 0 },
  { retentionDays: "x", minSessionMinutes: "12" },
];

const TAGS: readonly (string | null | undefined)[] = [
  "en-US",
  "pt-BR",
  "pt",
  "pt_PT",
  "PT-br",
  "en-GB",
  "es-419",
  "zh-Hant-TW",
  "x",
  "",
  " fr-CA ",
  null,
  undefined,
];

function checksOfLocales(api: Api) {
  const shipped = ["en-US", "pt-BR"];
  return {
    parseTag: TAGS.map((t) => api.parseTag(t)),
    resolveLocale: TAGS.map((t) => api.resolveLocale(t, shipped, "en-US")),
    fill: [
      api.fill("{a} and {b}", { a: 1 }),
      api.fill("{count} min", { count: 0 }),
      api.fill("no {Upper}", { Upper: "x" }),
    ],
    selectForm: [
      api.selectForm({ other: "o", one: "1", "=2": "two" }, 2, "other"),
      api.selectForm({ other: "o", one: "1" }, 1, "one"),
      api.selectForm({ other: "o" }, 1, "one"),
    ],
    // The hidden games came after the recording; their own test reads them.
    settings: SETTINGS.map((s) => {
      const {
        hiddenGames: _hidden,
        mergeGapMinutes: _gap,
        idleLeftOut: _leftOut,
        ...recorded
      } = api.engineSettings(s);
      return recorded;
    }),
  };
}

const DURATIONS = [
  0,
  59 * SECOND,
  MINUTE,
  90 * SECOND,
  42 * MINUTE,
  59 * MINUTE + 31 * SECOND,
  HOUR,
  75 * MINUTE,
  105 * MINUTE,
  9 * HOUR + 50 * MINUTE,
  10 * HOUR,
  12 * HOUR + 31 * MINUTE,
];

const EVIDENCE: readonly Core.Evidence[] = [
  { kind: "sessions-week", count: 1 },
  { kind: "sessions-week", count: 2 },
  { kind: "sessions-week", count: 7 },
  { kind: "days-week", count: 1 },
  { kind: "days-week", count: 3 },
  { kind: "time-week", ms: 3 * HOUR },
  { kind: "last-played", daysAgo: 0 },
  { kind: "last-played", daysAgo: 1 },
  { kind: "last-played", daysAgo: 21 },
  { kind: "resumed", count: 1 },
  { kind: "resumed", count: 2 },
  { kind: "resumed", count: 4 },
  { kind: "current", ms: null, uncertain: true },
  { kind: "current", ms: 42 * MINUTE, uncertain: true },
  { kind: "current", ms: 2 * HOUR, uncertain: false },
];

function texts(api: Api, t: Translate) {
  const pairs = EVIDENCE.flatMap((a) => EVIDENCE.map((b) => [a, b]));
  return {
    durations: DURATIONS.map((ms) => api.formatDuration(ms, t)),
    describe: EVIDENCE.map((e) => api.describe(e, t)),
    explain: pairs.map((pair) => api.explain(pair, undefined, t)),
    places: [undefined, 0, 1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101].map((n) =>
      api.explain(EVIDENCE.slice(0, 1), n, t),
    ),
  };
}

function checksOfI18n(api: Api) {
  let listener: (tag: string) => void = () => undefined;
  let current = "pt-PT";
  const i18n = api.i18n({
    current: () => current,
    onChange: (next) => {
      listener = next;
      return () => undefined;
    },
  });
  const steps: unknown[] = [];
  const look = () =>
    steps.push({ state: i18n.state.get(), text: i18n.t("explanation.resumed", { count: 2 }) });
  look();
  for (const tag of ["en-AU", "en-US", "pt-BR", "de", ""]) {
    current = tag;
    listener(tag);
    look();
  }
  i18n.dispose();
  return steps;
}

function checks(api: Api) {
  return {
    signals: checksOfSignals(api),
    time: checksOfTime(api),
    records: checksOfRecords(api),
    locales: checksOfLocales(api),
    english: texts(api, api.reasons.en),
    portuguese: texts(api, api.reasons.pt),
    i18n: checksOfI18n(api),
  };
}

/** The effective time of each event, and the sleeps read from the clocks. */
function timeline(api: Api, events: readonly Core.RawEvent[]) {
  const { timed, clock } = api.normalizeTimes(events);
  return { clock, timed: timed.map(({ e, t, slept }) => [e.seq, t, slept ?? null]) };
}

function sessionsOfStream(api: Api, seed: number, jumps: boolean) {
  const { events, now, lastRun } = api.stream(seed, jumps);
  const live = api.buildSessions(events, now, {}, lastRun);
  const all = [...live.sessions, ...live.open];
  return {
    times: timeline(api, events),
    live,
    closed: api.buildSessions(events, now),
    strict: api.buildSessions(
      events,
      now,
      { minSessionMs: MINUTE, mergeGapMs: 0, clockToleranceMs: SECOND },
      lastRun,
    ),
    overlap: api.overlapMs(all),
    total: api.totalActiveMs(all),
    daily: ZONES.map((tz) => api.foldIntoDaily([], live.sessions, DEVICE, tz)),
    merged: api.mergeSessions(live.sessions, live.open).map((s) => s.id),
    aggregate: api.aggregate(live.sessions, now, {}, []),
    rank: api.rank({ sessions: live.sessions, open: live.open, now }),
  };
}

function streams(api: Api) {
  return SEEDS.flatMap((seed) =>
    [false, true].map((jumps) => ({ seed, jumps, ...sessionsOfStream(api, seed, jumps) })),
  );
}

/** A scenario's earlier runs and its live signals, written into a store as if captured. */
async function captured(api: Api, scenario: Testing.Scenario, device = DEVICE) {
  const kv = api.memoryKeyValue();
  const store = await api.HistoryStore.open(kv, { newDeviceId: () => device });
  await api.seedHistory(store, scenario, api.T0);
  await store.startRun();
  for (const step of [...scenario.live].sort((a, b) => a.offsetMs - b.offsetMs)) {
    const at = api.T0 + step.offsetMs;
    await store.append(step.signal, at, at);
  }
  await store.flush();
  return { kv, store };
}

function games(view: Core.HistoryView): number[] {
  const ids = [...view.sessions, ...view.open, ...view.daily].map((s) => s.appId);
  return [...new Set(ids)].sort((a, b) => a - b);
}

function cardTexts(api: Api, cards: readonly Core.ContextCard[]) {
  return cards.map((card) => ({
    en: api.explain(card.evidence, card.place, api.reasons.en),
    pt: api.explain(card.evidence, card.place, api.reasons.pt),
  }));
}

function aggregateParts(api: Api, view: Core.HistoryView, now: number, tz: number) {
  const o = { ...api.DEFAULT_RANKER_OPTIONS, tzOffsetMin: tz };
  return api.aggregate(view.sessions, now, o, view.daily).map((g) => {
    const parts = api.scoreParts(g, now, o);
    const evidence = api.evidenceFor(g, now, o);
    return {
      g,
      parts,
      score: api.score(parts, o.weights),
      evidence,
      type: api.cardType("context", evidence),
    };
  });
}

const RANKER_VARIANTS: readonly Partial<Core.RankerOptions>[] = [
  {},
  { maxCards: 3 },
  { maxCards: 0 },
  { showCurrent: false },
  { minScore: 0.1, minSessions: 1, minActiveMs: 0 },
  { weights: { recency: 1, repeatDays: 0, duration: 0, continuity: 0 } },
  { weights: { recency: -1, repeatDays: 0, duration: 0, continuity: 0 } },
];

function rankings(api: Api, view: Core.HistoryView, now: number, tz: number) {
  return RANKER_VARIANTS.map((o) => {
    const result = api.rank(
      { sessions: view.sessions, daily: view.daily, open: view.open, now },
      { tzOffsetMin: tz, ...o },
    );
    return { result, texts: cardTexts(api, result.cards) };
  });
}

function summaries(api: Api, view: Core.HistoryView, now: number, tz: number) {
  const today = api.dayIndex(now, tz);
  const spans: Core.SummarySpan[] = [
    ...PERIODS,
    { from: today - 9, to: today - 2 },
    { from: today - 400, to: today },
  ];
  return spans.map((period) => {
    const input = { ...view, now, tzOffsetMin: tz, period };
    return {
      summary: api.summarize(input),
      empty: api.emptySummary(period, now, tz),
      details: games(view).map((appId) => api.gameDetail(input, appId)),
    };
  });
}

function readings(api: Api, store: Core.HistoryStore, now: number, tz: number) {
  const view = store.view(now, {}, tz);
  return {
    tz,
    view,
    current: api.currentSession(view.open),
    rankings: rankings(api, view, now, tz),
    parts: aggregateParts(api, view, now, tz),
    summaries: summaries(api, view, now, tz),
    exported: api.exportHistory({ view, now, tzOffsetMin: tz, timeZone: "America/Sao_Paulo" }),
  };
}

async function importInto(api: Api, text: string, policy: Partial<Core.RetentionPolicy> = {}) {
  const kv = api.memoryKeyValue();
  const store = await api.HistoryStore.open(kv, { newDeviceId: () => OTHER_DEVICE, policy });
  const file = api.readExport(text);
  if (!file) return { file };
  const first = await store.merge(file, api.T0 + HOUR, {}, 180);
  const again = await store.merge(file, api.T0 + HOUR, {}, 180);
  await store.flush();
  return { file, first, again, view: store.view(api.T0 + HOUR, {}, 180), dump: kv.dump() };
}

async function laterOn(api: Api, store: Core.HistoryStore, kv: Core.MemoryKeyValue) {
  const steps = [3 * DAY, 40 * DAY, 800 * DAY];
  const out: unknown[] = [];
  for (const after of steps) {
    const now = api.T0 + after;
    const compacted = await store.compact(now, {}, 180);
    await store.flush();
    out.push({ after, compacted, view: store.view(now, {}, 180), dump: kv.dump() });
  }
  return out;
}

async function corrections(api: Api, store: Core.HistoryStore) {
  const now = api.T0 + HOUR;
  const view = store.view(now);
  const first = view.sessions[0]?.id ?? "none";
  const open = view.open[0]?.id ?? "none";
  const asked: [string, number][] = [
    [first, 17 * MINUTE],
    [first, 17 * MINUTE + 1],
    [first, 0],
    [first, 13 * HOUR],
    [open, 5 * MINUTE],
    ["unknown", 5 * MINUTE],
  ];
  const answers: boolean[] = [];
  for (const [id, ms] of asked) answers.push(await store.correct(id, ms, now));
  return { answers, view: store.view(now) };
}

async function scenarioRecord(api: Api, scenario: Testing.Scenario) {
  const { kv, store } = await captured(api, scenario);
  const afterCapture = kv.dump();
  const now = api.T0;
  const read = ZONES.map((tz) => readings(api, store, now, tz));
  const exported = api.exportHistory({ view: store.view(now), now, tzOffsetMin: 0 });
  const imported = await importInto(api, exported);
  const narrow = await importInto(api, exported, { aggregateDays: 2 });
  const corrected = await corrections(api, store);
  const later = await laterOn(api, store, kv);
  await store.purge();
  return { afterCapture, read, imported, narrow, corrected, later, purged: kv.dump() };
}

async function scenarios(api: Api) {
  const out: Record<string, unknown> = {};
  for (const id of Object.keys(api.SCENARIOS).sort())
    out[id] = await scenarioRecord(api, api.SCENARIOS[id]);
  return out;
}

const MALFORMED: readonly ((entry: Record<string, unknown>) => Record<string, unknown>)[] = [
  (e) => ({ ...e, id: "short" }),
  (e) => ({ ...e, id: `${DEVICE}x${String(e.id).slice(33)}` }),
  (e) => ({ ...e, appId: 0 }),
  (e) => ({ ...e, name: 5 }),
  (e) => ({ ...e, start: "2026-10-15T12:00:00" }),
  (e) => ({ ...e, end: "1970-01-01T00:00:00.000Z" }),
  (e) => ({ ...e, activeSeconds: -1 }),
  (e) => ({ ...e, activeSeconds: 3650 * 86_400 + 1 }),
  (e) => ({ ...e, observedSeconds: 1.5 }),
  (e) => ({ ...e, source: "guess" }),
  (e) => ({ ...e, source: "manual", activeSeconds: 60 }),
  (e) => ({ ...e, account: "nobody" }),
  (e) => ({ ...e, account: ACCOUNT }),
  (e) => ({ ...e, marks: ["start-uncertain", "capped"] }),
  (e) => ({ ...e, marks: ["odd"] }),
  (e) => ({ ...e, marks: "capped" }),
  (e) => ({ ...e, battery: { state: "charge", from: 10, to: 20 } }),
  (e) => ({ ...e, battery: { state: "drain", from: 10, to: 20 } }),
  (e) => ({ ...e, battery: { state: "discharge", from: -1, to: 20 } }),
  (e) => ({ ...e, kind: "daily" }),
  (e) => ({ ...e, kind: "other" }),
];

const MALFORMED_DAILY: readonly ((entry: Record<string, unknown>) => Record<string, unknown>)[] = [
  (e) => ({ ...e, day: "2026-1-1" }),
  (e) => ({ ...e, sessions: 0 }),
  (e) => ({ ...e, corrected: 2 }),
  (e) => ({ ...e, corrected: -2 }),
  (e) => ({ ...e, id: `${DEVICE}/1/2/none` }),
  (e) => ({ ...e, account: ACCOUNT }),
];

function fileWith(entries: readonly unknown[], more: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: "quicklayer-history",
    version: 1,
    durationUnit: "seconds",
    device: DEVICE,
    entries,
    ...more,
  });
}

/** A history with sessions and folded days, as a file, and that file broken in each way the reader refuses. */
async function imports(api: Api) {
  const { store } = await captured(api, api.SCENARIOS["busy-month"]);
  await store.compact(api.T0 + 12 * DAY, {}, 0);
  const view = store.view(api.T0 + 12 * DAY, {}, 0);
  const doc = JSON.parse(api.exportHistory({ view, now: api.T0 + 12 * DAY, tzOffsetMin: 0 }));
  const entries = doc.entries as Record<string, unknown>[];
  const session = entries.find((e) => e.kind === "session") ?? {};
  const daily = entries.find((e) => e.kind === "daily") ?? {};
  const texts = [
    JSON.stringify(doc),
    "not json",
    fileWith([], { format: "other" }),
    fileWith([], { version: 2 }),
    fileWith([], { durationUnit: "ms" }),
    fileWith([], { device: "x" }),
    fileWith([], { entries: {} }),
    fileWith([null, 3, "x", session, daily]),
    ...MALFORMED.map((change) => fileWith([change(session)])),
    ...MALFORMED_DAILY.map((change) => fileWith([change(daily)])),
  ];
  return texts.map((text) => api.readExport(text));
}

const STORED: readonly Record<string, unknown>[] = [
  {},
  { raw: [{ kind: "checkpoint" }], sessions: "x" },
  { meta: { schema: 3, device: DEVICE }, prefs: { paused: true } },
  { ...LEGACY_DAILY, prefs: { paused: true } },
  { meta: { schema: 0 }, prefs: { paused: true }, sessions: [] },
  {
    meta: { schema: 2, nextSeq: 2, run: 1, device: DEVICE },
    raw: [
      { kind: "app.start", appId: "910001", seq: 7, run: 1, at: 0, mono: 0 },
      { kind: "app.stop", appId: "x", seq: 8, run: 1, at: 1, mono: 1 },
    ],
    sessions: [{ id: "910001@1", appId: "910001", start: 0, end: 1, activeMs: 1, flags: {} }],
    daily: [{ appId: "910001", day: 0, start: 0, end: 1, sessions: 1, activeMs: 1 }],
    corrections: [{ sessionId: "910001@1", activeMs: MINUTE, at: 2 }, { bad: true }],
  },
];

async function openOne(api: Api, data: Record<string, unknown>) {
  const kv = api.memoryKeyValue(data);
  const store = await api.HistoryStore.open(kv, { newDeviceId: () => OTHER_DEVICE });
  await store.startRun();
  const appended = await store.append({ kind: "app.start", appId: 1 }, api.T0, 0);
  const twice = await store.append({ kind: "app.start", appId: 1 }, api.T0, 0);
  await store.flush();
  return {
    status: store.status,
    paused: store.paused,
    writable: store.writable,
    appended,
    twice,
    view: store.view(api.T0),
    dump: kv.dump(),
  };
}

/** A random stream written through the store run by run, compacted every so often. */
async function throughStore(api: Api, seed: number) {
  const { events, now } = api.stream(seed, true, 200);
  const kv = api.memoryKeyValue();
  const store = await api.HistoryStore.open(kv, {
    newDeviceId: () => DEVICE,
    policy: { rawKeepMs: HOUR, maxRawEvents: 150 },
  });
  let run = 0;
  const reports: unknown[] = [];
  for (const e of events) {
    if (e.run !== run) {
      await store.startRun();
      run = e.run;
    }
    const { seq: _seq, run: _run, at, mono, ...signal } = e;
    await store.append(signal as Core.CaptureSignal, at, mono);
    if (e.seq % 40 === 0) reports.push(await store.compact(at));
  }
  await store.closeRun(now, now);
  await store.flush();
  return {
    reports,
    view: store.view(now),
    overflow: store.overflow,
    rawCount: store.rawCount,
    dump: kv.dump(),
  };
}

async function stores(api: Api) {
  const opened: unknown[] = [];
  for (const data of STORED) opened.push(await openOne(api, data));
  const streamed: unknown[] = [];
  for (const seed of SEEDS.slice(0, 5)) streamed.push(await throughStore(api, seed));
  return { opened, streamed, imports: await imports(api) };
}

function engineReads(engine: Core.Engine, appIds: readonly number[]) {
  const { storage: _storage, saveFailed: _saveFailed, ...state } = engine.state.get();
  const today = engine.today();
  const spans: Core.SummarySpan[] = [
    ...PERIODS,
    { from: today - 6, to: today },
    { from: today - 900, to: today + 5 },
  ];
  return {
    state,
    today,
    rank: engine.rankNow(),
    current: engine.current(),
    summaries: spans.map((span) => engine.summary(span)),
    details: appIds.map((appId) => engine.detail(appId, "week")),
  };
}

function scenarioGames(scenario: Testing.Scenario): number[] {
  const steps = [...scenario.history.flat(), ...scenario.live];
  const ids = steps.flatMap((step) => ("appId" in step.signal ? [step.signal.appId] : []));
  return [...new Set(ids)].sort((a, b) => a - b);
}

/** An account that never changes and a battery that loses a point a minute, from 90 %. */
function sources(api: Api, time: ReturnType<Api["manualTime"]>) {
  const level = () => 90 - (Math.floor((time.clock.now() - api.T0) / MINUTE) % 60);
  return {
    account: { current: () => ACCOUNT, onChange: () => () => undefined },
    battery: { current: () => ({ state: "discharging", level: level() }) },
  };
}

async function engineSteps(
  engine: Core.Engine,
  foreign: string,
  time: ReturnType<Api["manualTime"]>,
  ids: number[],
) {
  const out: Record<string, unknown> = { started: engineReads(engine, ids) };
  time.advance(30 * MINUTE);
  await flush();
  out.later = engineReads(engine, ids);
  out.wakeups = time.wakeups;
  const file = engine.exportFile();
  out.file = file;
  out.reimported = await engine.importText(file?.text ?? "");
  out.unreadable = await engine.importText("{}");
  out.foreign = await engine.importText(foreign);
  const closed = engine.detail(ids[0] ?? 0, "quarter").sessions.find((s) => s.endReason !== "open");
  out.corrected = await engine.correct(closed?.id ?? "none", 17 * MINUTE);
  await engine.setPaused(true);
  out.paused = engineReads(engine, ids);
  await engine.setPaused(false);
  engine.updateSettings({ retentionDays: 7, minSessionMinutes: 10, showCurrentSession: false });
  out.settings = engineReads(engine, ids);
  return out;
}

/** Another device's history of a busy month, as a file. */
async function foreignFile(api: Api): Promise<string> {
  const { store } = await captured(api, api.SCENARIOS["busy-month"], OTHER_DEVICE);
  const now = api.T0 - HOUR;
  return api.exportHistory({ view: store.view(now), now, tzOffsetMin: 0 });
}

async function engineRecord(api: Api, scenario: Testing.Scenario, foreign: string) {
  const time = api.manualTime();
  const kv = api.memoryKeyValue({
    meta: { schema: 2, nextSeq: 1, run: 0, overflow: 0, device: DEVICE },
  });
  const engine = api.createEngine({
    kv,
    storage: "persistent",
    source: api.createSyntheticSource(scenario, time),
    ...sources(api, time),
    clock: time.clock,
    scheduler: time.scheduler,
    beforeCapture: (history, now) => api.seedHistory(history, scenario, now),
  });
  await engine.start();
  const out = await engineSteps(engine, foreign, time, scenarioGames(scenario));
  await engine.dispose();
  out.disposed = kv.dump();
  return out;
}

async function engines(api: Api) {
  const out: Record<string, unknown> = {};
  const foreign = await foreignFile(api);
  for (const id of Object.keys(api.SCENARIOS).sort())
    out[id] = await engineRecord(api, api.SCENARIOS[id], foreign);
  return out;
}

/** Every fixture, by file name, as the text it is stored with. */
export async function record(api: Api): Promise<Record<string, string>> {
  return {
    "checks.json": canonical(checks(api)),
    "streams.json": canonical(streams(api)),
    "scenarios.json": canonical(await scenarios(api)),
    "stores.json": canonical(await stores(api)),
    "engine.json": canonical(await engines(api)),
  };
}
