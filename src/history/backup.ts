// The full backup: every essential dataset in the data library's text container. Bringing one
// back reads its documents as they are, then merges its history as the history file merges, so
// nothing is counted twice and nothing here is removed.
import { type Data, type Dataset, type ErrorCode, memoryStore, openData } from "@shelveslabs/data";
import { KEEP_ALL_DAYS } from "../engine/settings";
import type { BuilderOptions } from "../sessions/sessions";
import { exportHistory } from "./export";
import { type ExportFile, readExport } from "./import";
import { KEYS } from "./records";
import { HistoryStore } from "./store";
import {
  DATASETS,
  datasetOf,
  EARLIER_KEY,
  type HistoryKey,
  type KeyValue,
  NOTES_KEY,
  PRODUCT,
  REVISIONS_KEY,
  SETTINGS_DATASET,
} from "./storage";

/** The most a host's file member takes as text. */
export const BACKUP_LIMIT_BYTES = 8 * 1024 * 1024;

/**
 * The backup as a file to save, or why there is none: `too-large` past the host's text limit, or the data library's error code.
 */
export type BackupFile =
  | { readonly ok: true; readonly name: string; readonly text: string; readonly bytes: number }
  | { readonly ok: false; readonly reason: "too-large"; readonly bytes: number }
  | { readonly ok: false; readonly reason: ErrorCode };

const utf8Length = (text: string) =>
  typeof TextEncoder === "function" ? new TextEncoder().encode(text).length : text.length;

/** The full backup as a file named after its local day, refused past the host's text limit. */
export async function backupFile(data: Data, day: string): Promise<BackupFile> {
  const exported = await data.exportBackup({ container: "text" });
  if (!exported.ok) return { ok: false, reason: exported.code };
  const text = String(exported.value);
  const bytes = utf8Length(text);
  if (bytes > BACKUP_LIMIT_BYTES) return { ok: false, reason: "too-large", bytes };
  return { ok: true, name: `quicklayer-${day}.slvault`, text, bytes };
}

/** What a backup holds, read whole and checked. */
export interface BackupContents {
  /** When it was taken, in milliseconds since the epoch. */
  readonly createdAt: number;
  /** The history's keys as they were stored. */
  readonly history: Readonly<Record<string, unknown>>;
  readonly settings?: Readonly<Record<string, unknown>>;
}

/**
 * Why a backup's text is not used: `unreadable`, or `wrong-product` for another product's file.
 */
export type BackupRefusal = "unreadable" | "wrong-product";

async function scratch(): Promise<Data> {
  const { data } = await openData({ store: memoryStore(), product: PRODUCT });
  for (const each of DATASETS) data.registerDataset(each);
  return data;
}

const refusal = (code: string): BackupRefusal =>
  code === "wrong-product" ? "wrong-product" : "unreadable";

/** A backup's contents, or why it cannot be read: another product's file is refused whole. */
export async function readBackup(text: string): Promise<BackupContents | BackupRefusal> {
  const data = await scratch();
  const preview = await data.previewImport(text);
  if (!preview.ok) return refusal(preview.code);
  const settings = await documentValue(data, text, SETTINGS_DATASET);
  return {
    createdAt: Date.parse(preview.value.createdAt),
    history: await historyOf(data, text),
    ...(settings !== undefined && { settings: settings as Record<string, unknown> }),
  };
}

// Each dataset is read from the file as it is, with nothing brought in.
async function documentValue(
  data: Data,
  text: string,
  dataset: Dataset<unknown>,
): Promise<unknown> {
  const read = await data.backupDocuments(text, dataset);
  return read.ok ? read.value.documents[0]?.value : undefined;
}

const HISTORY: readonly HistoryKey[] = [
  ...Object.values(KEYS),
  REVISIONS_KEY,
  EARLIER_KEY,
  NOTES_KEY,
];

async function historyOf(data: Data, text: string): Promise<Record<string, unknown>> {
  const history: Record<string, unknown> = {};
  for (const key of HISTORY) {
    const value = await documentValue(data, text, datasetOf(key));
    if (value !== undefined) history[key] = value;
  }
  return history;
}

function memory(values: Readonly<Record<string, unknown>>): KeyValue {
  const held = new Map(Object.entries(values));
  return {
    get: async (key) => held.get(key),
    set: async (key, value) => void held.set(key, value),
    remove: async (key) => void held.delete(key),
  };
}

// A backup is read whole: what is too old to keep is for the history it goes into to say.
const EVERYTHING = { retentionDays: KEEP_ALL_DAYS, aggregateDays: KEEP_ALL_DAYS };

/** A backup's history as its own history file would carry it, ready to merge, with the notes no
 *  file carries; `options` are the ones its last sessions, still in the raw log, are built with. */
export async function backupHistory(
  contents: BackupContents,
  now: number,
  tzOffsetMin: number,
  options: Partial<BuilderOptions>,
): Promise<ExportFile | null> {
  const store = await HistoryStore.open(memory(contents.history), { policy: EVERYTHING });
  const view = store.view(now, options, tzOffsetMin);
  const file = readExport(exportHistory({ view, now, tzOffsetMin }));
  return file && view.notes ? { ...file, notes: view.notes.records } : file;
}
