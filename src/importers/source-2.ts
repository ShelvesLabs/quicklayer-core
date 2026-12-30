// The second source. It keeps one database for each account and exports nothing, so the one file
// read is that database, by the tables the edition hands over. Its rows have no id, no instant
// and no device: only a game, a local time and how long.
import type { HistoryImporter, ImportRefusal, KnownFile, SourceDatabase } from "./importer";
import { tableRows } from "./play-rows";
import { recognizeTables, type TablesMark } from "./recognition";

const DATABASE: SourceDatabase = {
  format: "source-2-tables",
  place: "SDH-PlayTime/users/{account}/storage.db",
  tables: {
    migration: ["id"],
    play_time: ["game_id", "date_time", "duration", "migrated"],
    game_dict: ["game_id", "name"],
    game_tracking_status: ["game_id", "status"],
    game_association: ["parent_game_id", "child_game_id"],
  },
};

// Before the third version a row does not say whether it is play or a change to a total.
const TABLES: TablesMark = {
  format: DATABASE.format,
  versionsTable: "migration",
  versionColumn: "id",
  versions: [3, 4, 5, 6, 7, 8, 9, 10],
};

function recognize(text: string): KnownFile | ImportRefusal {
  const known = recognizeTables(text, TABLES);
  if (typeof known === "string") return known;
  const { copied_at: madeAt, account } = known.root;
  // A row with any mark is a change to its game's total: play has none.
  return { version: known.version, rows: () => tableRows(known, { madeAt, account }, "total") };
}

/**
 * The importer of the second source this version reads.
 * @since 0.3.0
 */
export const source2: HistoryImporter = {
  origin: "source-2",
  name: "PlayTime",
  endings: [".db"],
  neverOpens: [],
  maxChars: 16 * 1024 * 1024,
  database: DATABASE,
  recognize,
};
