// The history's keys kept through the data library. Its keys hold their values as they always
// have, bare and unprefixed, so stored histories and their exports read the same; the library's
// own keys sit beside them, and restore points where the edition keeps them.
import {
  type Data,
  type Dataset,
  type Durability,
  type KeyValuePort,
  keyValueStore,
  openData,
  type Section,
  type StoredRecord,
} from "@shelveslabs/data";
import { isObject, KEYS } from "./records";

/** Where the revisions are kept: a key written with the first one, beside the six. */
export const REVISIONS_KEY = "revisions";
/** Where the totals with no date are kept, written with the first one. */
export const EARLIER_KEY = "earlier";
/** Where the states and the notes are kept, written with the first one. */
export const NOTES_KEY = "notes";

/** The slice of a key-value store the history needs; each edition's storage fits behind an adapter. */
export interface KeyValue {
  /** The value stored under `key`, or undefined when there is none. */
  get(key: string): Promise<unknown>;
  /** Stores `value` under `key`, replacing what was there. It must survive JSON. */
  set(key: string, value: unknown): Promise<void>;
  /** Removes `key`; nothing happens when it is absent. */
  remove(key: string): Promise<void>;
}

/** The edition's settings as a full backup carries them; each edition keeps them its own way. */
export interface SettingsValues {
  /** The settings as stored, or undefined while none were saved. */
  get(): Readonly<Record<string, unknown>> | undefined;
  /** Replaces the stored settings, as a restored backup asks. */
  set(values: Readonly<Record<string, unknown>>): void | Promise<void>;
}

/**
 * The time that dates the restore points.
 * @since 0.3.0
 */
export interface RestorePointClock {
  /** Wall time, in ms since the epoch. */
  now(): number;
  /** The IANA name of the time zone, when known. */
  readonly timeZone?: string;
  /** Minutes to add to UTC for the local time at an instant. */
  offsetMinutes(at: number): number;
}

/** Where the data library keeps what the history does not: both optional. */
export interface DataPlaces {
  /** Restore points; without it the history takes none. */
  readonly restorePoints?: KeyValue;
  /** The settings a full backup carries; without it a backup holds none. */
  readonly settings?: SettingsValues;
  /** Restore points are dated by it; the history's own keys carry no time. */
  readonly clock?: RestorePointClock;
}

export const PRODUCT = "quicklayer";
const NAMESPACE = "quicklayer";
const PREFIX = `${NAMESPACE}/`;

const anything = (value: unknown): value is unknown => value !== undefined;

// A restore and a backup merge the history by QuickLayer's own rules; the library keeps either side.
const kept = {
  merge: (current: unknown, incoming: unknown) => current ?? incoming,
  replace: (_current: unknown, incoming: unknown) => incoming,
};

const nextIn = (meta: unknown) =>
  isObject(meta) && Number.isSafeInteger(meta.nextSeq) ? (meta.nextSeq as number) : 0;

/** A restore point brings back the history of its day, and the numbers given since stay given:
 *  the meta it leaves has the higher next number of the two. */
function aheadOf(current: unknown, incoming: unknown): unknown {
  const given = nextIn(current);
  return isObject(incoming) && given > nextIn(incoming)
    ? { ...incoming, nextSeq: given }
    : incoming;
}

function dataset(id: string, durability: Durability, section?: Section): Dataset<unknown> {
  return {
    id,
    version: 1,
    scope: "device",
    durability,
    validate: anything,
    reconcile: id === KEYS.meta ? { ...kept, replace: aheadOf } : kept,
    ...(section && { section }),
  };
}

const HISTORY_KEYS = [
  KEYS.meta,
  KEYS.raw,
  KEYS.sessions,
  KEYS.daily,
  KEYS.corrections,
  REVISIONS_KEY,
  EARLIER_KEY,
  NOTES_KEY,
] as const;

/** The history's datasets: the meta, the raw log, the records, the aggregates, the corrections,
 *  the revisions, the totals with no date, and the states and notes. */
export const HISTORY_DATASETS: readonly Dataset<unknown>[] = HISTORY_KEYS.map((key) =>
  dataset(key, "essential", "history"),
);
export const PREFS_DATASET = dataset(KEYS.prefs, "essential");
export const SETTINGS_DATASET = dataset("settings", "essential");
/** What the views keep in memory: never in a backup. */
export const CACHE_DATASETS = [dataset("art", "cache"), dataset("rank", "cache")];

export const DATASETS: readonly Dataset<unknown>[] = [
  ...HISTORY_DATASETS,
  PREFS_DATASET,
  SETTINGS_DATASET,
  ...CACHE_DATASETS,
];

const PLAIN: ReadonlySet<string> = new Set([
  ...Object.values(KEYS),
  REVISIONS_KEY,
  EARLIER_KEY,
  NOTES_KEY,
]);

const BY_KEY = new Map(DATASETS.map((each) => [each.id, each]));

/** The dataset of one of the history's keys. */
export const datasetOf = (key: HistoryKey): Dataset<unknown> => BY_KEY.get(key) as Dataset<unknown>;

export type HistoryKey =
  | (typeof KEYS)[keyof typeof KEYS]
  | typeof REVISIONS_KEY
  | typeof EARLIER_KEY
  | typeof NOTES_KEY;

/** A document's header as the library wrote it; the bare value is what the edition stores. */
type Header = Omit<StoredRecord, "value">;

const FIRST: Header = { version: 1, revision: 1, updatedAt: 0 };

// `_journal` and `_staged:0` become `journal` and `staged-0`: names any edition's storage takes.
const nameOf = (key: string) => key.slice(1).replaceAll(":", "-");

const transient = (key: string) => key === "_journal" || key.startsWith("_staged:");

// The journal and its staged values, one at most for each dataset in a commit.
const TRANSIENT = ["_journal", ...DATASETS.map((_, at) => `_staged:${at}`)];

/** The library's keys of one place, under names any edition's storage takes. */
function named(kv: KeyValue): KeyValue {
  return {
    get: (key) => kv.get(nameOf(key)),
    set: (key, value) => kv.set(nameOf(key), value),
    remove: (key) => kv.remove(nameOf(key)),
  };
}

/** The journal's keys beside the history: looked for once, then followed, as only the port
 *  writes them. */
function journalPlace(kv: KeyValue) {
  const place = named(kv);
  let held: Set<string> | null = null;
  async function found(): Promise<Set<string>> {
    const values = await Promise.all(TRANSIENT.map((key) => place.get(key)));
    return new Set(TRANSIENT.filter((_, at) => values[at] !== undefined));
  }
  return {
    ...place,
    list: async () => {
      held ??= await found();
      return [...held];
    },
    set: async (key: string, value: unknown) => {
      await place.set(key, value);
      held?.add(key);
    },
    remove: async (key: string) => {
      await place.remove(key);
      held?.delete(key);
    },
  };
}

/**
 * The library's key-value port over the history's own: its keys bare, the settings through the
 * edition, the journal beside the history and the restore points in their own place. The
 * port lists what it holds by reading it, so no list of keys is ever written; the restore points
 * are found through their own index.
 */
export function plainPort(kv: KeyValue, places: DataPlaces = {}): KeyValuePort {
  const headers = new Map<string, Header>();
  const points = named(places.restorePoints ?? kv);
  const settings = places.settings;
  const journal = journalPlace(kv);
  const placeOf = (key: string) => (transient(key) ? journal : points);
  const wrap = (key: string, value: unknown): StoredRecord | undefined =>
    value === undefined ? undefined : { ...(headers.get(key) ?? FIRST), value };

  async function listed(): Promise<string[]> {
    const present = await Promise.all([...PLAIN].map(async (key) => [key, await kv.get(key)]));
    const keys = present.filter(([, value]) => value !== undefined).map(([key]) => key as string);
    if (settings?.get() !== undefined) keys.push(SETTINGS_DATASET.id);
    return [...keys, ...(await journal.list())];
  }

  async function read(key: string): Promise<unknown> {
    if (PLAIN.has(key)) return wrap(key, await kv.get(key));
    if (key === SETTINGS_DATASET.id) return wrap(key, settings?.get());
    return placeOf(key).get(key);
  }

  async function write(key: string, record: StoredRecord): Promise<void> {
    if (PLAIN.has(key)) {
      const { value, ...header } = record;
      headers.set(key, header);
      return kv.set(key, value);
    }
    if (key === SETTINGS_DATASET.id)
      return void (await settings?.set(record.value as Readonly<Record<string, unknown>>));
    return placeOf(key).set(key, record);
  }

  // The settings are the edition's: the library never removes them.
  async function remove(key: string): Promise<void> {
    if (PLAIN.has(key)) return kv.remove(key);
    if (key !== SETTINGS_DATASET.id) return placeOf(key).remove(key);
  }

  const inner = (key: string) => key.slice(PREFIX.length);
  return {
    kind: "persistent",
    read: (key) => read(inner(key)),
    write: (key, value) => write(inner(key), value as StoredRecord),
    remove: (key) => remove(inner(key)),
    list: async () => (await listed()).map((key) => PREFIX + key),
  };
}

// The history's documents carry no time of their own; only restore points are dated.
const STILL: RestorePointClock = { now: () => 0, offsetMinutes: () => 0 };

// The keys a build that knows only the six takes for the library's own.
const LATER_KEYS = [REVISIONS_KEY, EARLIER_KEY, NOTES_KEY];

/** Such a build, finishing a write of several keys that was cut short, puts the value of one of
 *  these where it keeps the restore points, under the library's name for it. It goes back under
 *  its key, so the write ends whole, and nothing stays there. */
async function putBack(key: string, kv: KeyValue, points: KeyValue): Promise<void> {
  const record = await points.get(nameOf(key));
  if (record === undefined) return;
  if (isObject(record) && record.value !== undefined) await kv.set(key, record.value);
  await points.remove(nameOf(key));
}

/** The history's data over its key-value store, every dataset registered. */
export async function openHistoryData(kv: KeyValue, places: DataPlaces = {}): Promise<Data> {
  const points = places.restorePoints ?? kv;
  // What fails here is tried again the next time the history opens.
  await Promise.all(LATER_KEYS.map((key) => putBack(key, kv, points).catch(() => undefined)));
  const store = keyValueStore(plainPort(kv, places), NAMESPACE);
  const { data } = await openData({ store, product: PRODUCT, clock: places.clock ?? STILL });
  for (const each of DATASETS) data.registerDataset(each);
  return data;
}
