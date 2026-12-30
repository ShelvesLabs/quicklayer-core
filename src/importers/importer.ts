// What the import asks of each program's importer, of the edition and of the engine.
import type { Engine } from "../engine/engine";
import type { LibraryShortcut } from "./games";
import type { SourceRows } from "./rows";

/**
 * Why a file is not read at all: it is over the importer's size, it is not one of the program's
 * files, it is one in a version the importer does not know, it is cut short or lacks a part, or
 * it holds more sessions and totals than one import takes.
 * @since 0.3.0
 */
export type ImportRefusal =
  | "too-large"
  | "not-this-source"
  | "unknown-version"
  | "damaged"
  | "too-many";

/**
 * A file an importer knows as one of its program's.
 * @since 0.3.0
 */
export interface KnownFile {
  /** The version of the program's format it is in. */
  readonly version: number;
  /** What it holds, in the file's own words, or why it is not read after all. */
  rows(): SourceRows | ImportRefusal;
}

/**
 * A database a program keeps its history in. No importer opens one: the edition copies it, reads
 * the copy and hands over the tables named here as the text of one JSON object, with `format`,
 * `tables` (each table a list of rows, each row an object by column) and, where it knows them,
 * `account` (the number of the account the database is of) and `copied_at` (when it was copied,
 * ISO 8601 in UTC).
 * @since 0.3.0
 */
export interface SourceDatabase {
  /** What the edition writes under `format`. */
  readonly format: string;
  /** Where the program keeps one account's database, from the folder plugins keep their data
   *  in on the device; `{account}` stands for the account's number. */
  readonly place: string;
  /** The tables to take, each with the columns to take of it. What the database lacks is left
   *  out, a table or a column. */
  readonly tables: Readonly<Record<string, readonly string[]>>;
  /** Where the program also packs the database in an archive: the name of the archive's
   *  manifest, a JSON file handed over whole under `manifest`, and the database's name in it. */
  readonly archive?: { readonly manifest: string; readonly database: string };
}

/**
 * One program's history files, read into rows. An importer only reads the text it is given: it
 * opens no file and stores nothing.
 * @since 0.3.0
 */
export interface HistoryImporter {
  /** The id its play is kept under: fixed, and never the program's name. */
  readonly origin: string;
  /** The program's name, for the import's own choice, help and messages; shown nowhere else. */
  readonly name: string;
  /** The endings of the files it reads, each with its dot. */
  readonly endings: readonly string[];
  /** How the names of the files the program exports begin. An edition that suggests files to
   *  pick suggests only those named so, and opens none to find out. */
  readonly exportPrefix?: string;
  /** Names of files it is never given, in lower case: see {@link opensName}. */
  readonly neverOpens: readonly string[];
  /** The most characters one of its files holds. */
  readonly maxChars: number;
  /** The program's database, where the importer reads one. */
  readonly database?: SourceDatabase;
  /** Tells by the text alone whether it is one of the program's files. */
  recognize(text: string): KnownFile | ImportRefusal;
}

/**
 * What a reading needs from its edition.
 * @since 0.3.0
 */
export interface ReadContext {
  /**
   * The account's id in this history for the number a file names, or null for a number the
   * edition does not take. The number is kept nowhere.
   */
  account(number: string): Promise<string | null>;
  /**
   * The import's time zone, an IANA name: the one the edition kept at the first import that
   * needed it, or this device's while it keeps none. Local times are read in it.
   */
  readonly timeZone?: string;
  /**
   * This device's shortcuts, or null while the client's library has not answered: until then
   * every shortcut of a file is to link.
   */
  shortcuts(): Promise<readonly LibraryShortcut[] | null>;
}

/**
 * The part of the engine an import goes through.
 * @since 0.3.0
 */
export type ImportEngine = Pick<
  Engine,
  "state" | "historyView" | "previewPlan" | "importPlan" | "restorePoints" | "useRestorePoint"
>;
