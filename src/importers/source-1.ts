// The first source. Three of its files are read: the JSON it exports, as it is, and its database,
// from the device or from the backup the program packs, by the tables the edition hands over.
import { isObject } from "../history/records";
import type { HistoryImporter, ImportRefusal, KnownFile, SourceDatabase } from "./importer";
import { type Item, type Parts, rowsOf, tableRows } from "./play-rows";
import {
  type JsonMark,
  type KnownTables,
  recognizeJson,
  recognizeTables,
  type TablesMark,
} from "./recognition";
import type { SourceRows } from "./rows";

const EXPORT: JsonMark = {
  key: "format",
  format: "decky-metadata-playtime-export",
  versionKey: "format_version",
  versions: [1],
};

const DATABASE: SourceDatabase = {
  format: "source-1-tables",
  place: "Decky-Metadata/playtime/users/{account}/playtime.db",
  tables: {
    migration: ["id"],
    play_time: [
      "game_id",
      "date_time",
      "duration",
      "started_at_utc",
      "session_id",
      "device_id",
      "migrated",
    ],
    game_dict: ["game_id", "name"],
    game_tracking_status: ["game_id", "status"],
    game_association: ["parent_game_id", "child_game_id"],
    game_finished: ["game_id", "finished"],
  },
  archive: { manifest: "manifest.json", database: "playtime.db" },
};

const TABLES: TablesMark = {
  format: DATABASE.format,
  versionsTable: "migration",
  versionColumn: "id",
  versions: [17, 18],
};

/** What the manifest of a backup says it is. */
const BACKUP = { format: "decky-metadata-playtime-backup", format_version: 1 };

/** A part of the export that is a list; it may lack any but its rows. Null for a part of another
 *  kind. */
function listIn(root: Item, key: string, needed = false): readonly unknown[] | null {
  const part = root[key] ?? (needed ? null : []);
  return Array.isArray(part) ? part : null;
}

function exportParts(root: Item): Parts | null {
  const rows = listIn(root, "sessions", true);
  const rest = ["games", "tracking_status", "associations"].map((key) => listIn(root, key));
  if (!rows || rest.includes(null)) return null;
  const [games, rules, groups] = rest as (readonly unknown[])[];
  return { rows, names: games, rules, groups, finished: games };
}

function exportRows(root: Item): SourceRows | ImportRefusal {
  const parts = exportParts(root);
  if (!parts) return "damaged";
  return rowsOf(parts, { madeAt: root.exported_at, account: root.steam_id }, "unknown");
}

/** Why the tables of a backup are not read, by its manifest; null for a backup this importer
 *  knows and for a database that came in no backup. */
function backupRefusal(manifest: unknown): ImportRefusal | null {
  if (manifest === undefined) return null;
  if (!isObject(manifest) || manifest.format !== BACKUP.format) return "not-this-source";
  return manifest.format_version === BACKUP.format_version ? null : "unknown-version";
}

/** A backup tells its date and account in its manifest; a database read where the program keeps
 *  it has the ones the edition gave. */
function tablesHead({ manifest, copied_at, account }: Item) {
  return isObject(manifest)
    ? { madeAt: manifest.created_at, account: manifest.steam_id }
    : { madeAt: copied_at, account };
}

function tablesFile(known: KnownTables | ImportRefusal): KnownFile | ImportRefusal {
  if (typeof known === "string") return known;
  const refusal = backupRefusal(known.root.manifest);
  if (refusal) return refusal;
  return {
    version: known.version,
    rows: () => tableRows(known, tablesHead(known.root), "unknown"),
  };
}

function recognize(text: string): KnownFile | ImportRefusal {
  const exported = recognizeJson(text, EXPORT);
  if (exported === "not-this-source") return tablesFile(recognizeTables(text, TABLES));
  if (typeof exported === "string") return exported;
  return { version: exported.version, rows: () => exportRows(exported.root) };
}

/**
 * The importer of the first source this version reads.
 * @since 0.3.0
 */
export const source1: HistoryImporter = {
  origin: "source-1",
  name: "Decky Metadata",
  endings: [".json", ".zip", ".db"],
  exportPrefix: "Decky-Metadata-PlayTime-",
  // Where the program keeps the user's cloud credential, beside its history.
  neverOpens: ["r2.json"],
  maxChars: 16 * 1024 * 1024,
  database: DATABASE,
  recognize,
};
