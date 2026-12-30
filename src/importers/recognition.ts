// Telling whose file a text is, by its content alone. A refusal is one fixed reason: it carries
// nothing of the file, and no parser's words.
import { isObject } from "../history/records";
import type { HistoryImporter, ImportRefusal } from "./importer";

/**
 * How a program marks its JSON files.
 * @since 0.3.0
 */
export interface JsonMark {
  /** The key at the file's root that names the format. */
  readonly key: string;
  /** The text the program writes under it. */
  readonly format: string;
  /** The key at the root that holds the format's version, a number. */
  readonly versionKey: string;
  /** The versions the importer reads. */
  readonly versions: readonly number[];
}

/**
 * A JSON file that carries a program's mark, in a version its importer reads.
 * @since 0.3.0
 */
export interface MarkedJson {
  /** The version it is in. */
  readonly version: number;
  /** Its root. */
  readonly root: Readonly<Record<string, unknown>>;
}

/** The text's JSON value; a byte order mark before it is not part of it. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return undefined;
  }
}

/** A text that is no JSON, yet names the format, is a file of the program that ends too soon. */
const cut = (text: string, format: string): ImportRefusal =>
  text.includes(JSON.stringify(format)) ? "damaged" : "not-this-source";

/**
 * Reads a text as one of a program's JSON files, or tells why it is not read: another program's,
 * or no file of any; this program's in a version the importer does not know; or this program's,
 * cut short.
 * @since 0.3.0
 */
export function recognizeJson(text: string, mark: JsonMark): MarkedJson | ImportRefusal {
  const root = parsed(text);
  if (root === undefined) return cut(text, mark.format);
  if (!isObject(root) || root[mark.key] !== mark.format) return "not-this-source";
  const version = root[mark.versionKey];
  if (typeof version !== "number" || !mark.versions.includes(version)) return "unknown-version";
  return { version, root };
}

/**
 * How an importer knows the tables of its program's database, as the edition hands them over.
 * @since 0.3.0
 */
export interface TablesMark {
  /** The text under `format` at the root: the importer's `database.format`. */
  readonly format: string;
  /** The table with one row for each version the database went through. */
  readonly versionsTable: string;
  /** That table's column with the version, a number: the highest is the database's. */
  readonly versionColumn: string;
  /** The versions the importer reads. */
  readonly versions: readonly number[];
}

/**
 * The tables of a program's database, in a version its importer reads.
 * @since 0.3.0
 */
export interface KnownTables {
  /** The database's version. */
  readonly version: number;
  /** The root of what the edition handed over. */
  readonly root: Readonly<Record<string, unknown>>;
  /** The tables, each a list of rows. */
  readonly tables: Readonly<Record<string, readonly unknown[]>>;
}

type Tables = KnownTables["tables"];

const areLists = (tables: Readonly<Record<string, unknown>>): tables is Tables =>
  Object.values(tables).every((rows) => Array.isArray(rows));

/** The tables under a root, when each one is a list. */
const tablesOf = (part: unknown): Tables | null => (isObject(part) && areLists(part) ? part : null);

function highest(rows: readonly unknown[], column: string): number | null {
  const versions = rows.flatMap((row) => (isObject(row) ? [row[column]] : []));
  const numbers = versions.filter((v): v is number => Number.isSafeInteger(v));
  return numbers.reduce<number | null>((max, v) => Math.max(max ?? v, v), null);
}

/** The tables under a root in the mark's format; why not, for any other root. */
function markedTables(root: unknown, format: string): Tables | ImportRefusal {
  if (!isObject(root) || root.format !== format) return "not-this-source";
  return tablesOf(root.tables) ?? "damaged";
}

/**
 * Reads a text as the tables of a program's database, or tells why it is not read. A database
 * that keeps no versions is not the program's.
 * @since 0.3.0
 */
export function recognizeTables(text: string, mark: TablesMark): KnownTables | ImportRefusal {
  const root = parsed(text);
  if (root === undefined) return cut(text, mark.format);
  const tables = markedTables(root, mark.format);
  if (typeof tables === "string") return tables;
  const version = highest(tables[mark.versionsTable] ?? [], mark.versionColumn);
  if (version === null) return "not-this-source";
  if (!mark.versions.includes(version)) return "unknown-version";
  return { version, root: root as KnownTables["root"], tables };
}

/** A file nobody vouches for can break its importer: that is a damaged file, told as one, with
 *  nothing of what broke. */
export function orDamaged<T>(read: () => T): T | "damaged" {
  try {
    return read();
  } catch {
    return "damaged";
  }
}

/**
 * The importer whose program wrote the text, also when it does not read that file; null when none
 * of them knows it. For a file picked under the wrong program.
 * @since 0.3.0
 */
export function importerFor(
  text: string,
  importers: readonly HistoryImporter[],
): HistoryImporter | null {
  const isIts = (importer: HistoryImporter) =>
    orDamaged(() => importer.recognize(text) !== "not-this-source") === true;
  return importers.find(isIts) ?? null;
}
