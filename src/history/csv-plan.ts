// Any other table of sessions, read as the caller says: which column is what, in which unit and in
// which time zone. What the table does not say is asked for, never guessed.
import { isAppId } from "../sessions/events";
import { HOUR, MINUTE, SECOND } from "../shared/time";
import { type CsvLimit, type CsvTable, readCsv, type Row } from "./csv";
import { isoInstants, lacksZone, offsetsOf } from "./instants";
import type { ImportPlan, PlannedSession } from "./plan";

const UNITS = { milliseconds: 1, seconds: SECOND, minutes: MINUTE, hours: HOUR };

/**
 * The columns of a table of sessions, by their names in its header. The start and one of the end
 * and the duration are needed, and one of the app id and the name.
 * @since 0.3.0
 */
export interface CsvColumns {
  /** When each session started. */
  readonly start: string;
  /** When it ended; without it, the duration after the start. */
  readonly end?: string;
  /** The time played; without it, all of the time from start to end. */
  readonly duration?: string;
  /** The game's app id. A row with none waits to be linked by its name. */
  readonly appId?: string;
  /** The game's name. */
  readonly name?: string;
  /** The session's id where it came from. */
  readonly id?: string;
  /** The device it was played on. */
  readonly device?: string;
}

/**
 * How to read a table of sessions.
 * @since 0.3.0
 */
export interface CsvReading {
  /** The source's id, as {@link ImportPlan} takes it. */
  readonly origin: string;
  /** Which column is what. */
  readonly columns: CsvColumns;
  /** The unit of the duration column. */
  readonly durationUnit?: keyof typeof UNITS;
  /** How the instants are written: ISO 8601 when left out, or a count since the epoch. */
  readonly instants?: "iso" | "seconds" | "milliseconds";
  /** The IANA time zone of the dates that name none. */
  readonly timeZone?: string;
  /** The account the play is of, by its id in the history. */
  readonly account?: string;
}

/**
 * Why a table is not read: over a {@link CsvLimit}, a column named that it lacks, no column to tell
 * the time or the game from, a duration with no unit, a date with no time zone, or a time zone
 * that is not one.
 * @since 0.3.0
 */
export type CsvRefusal =
  | CsvLimit
  | "missing-column"
  | "unit-needed"
  | "time-zone-needed"
  | "bad-time-zone";

/** Digits with an optional decimal point; a comma may be either mark, so it is no number. */
const numberIn = (text: string) => (/^\d+(\.\d+)?$/.test(text.trim()) ? Number(text) : Number.NaN);

type Instants = (text: string) => number;

/** How the reading's instants are read, or null when its time zone is not one. */
function instantsOf({ instants = "iso", timeZone = "UTC" }: CsvReading): Instants | null {
  if (instants !== "iso") return (text) => Math.round(numberIn(text) * UNITS[instants]);
  const offset = offsetsOf(timeZone);
  return offset && isoInstants(offset);
}

/** Whether a date of the table names no time zone and the reading gives none. */
function needsZone({ rows }: CsvTable, { instants = "iso", timeZone, columns }: CsvReading) {
  if (instants !== "iso" || timeZone !== undefined) return false;
  const dated = [columns.start, columns.end].filter((name) => name !== undefined);
  return rows.some((row) => dated.some((name) => lacksZone(row(name))));
}

function missingColumn({ columns }: CsvTable, asked: CsvColumns): boolean {
  const named = Object.values(asked).filter((name) => name !== undefined);
  const told = (asked.end ?? asked.duration) && (asked.appId ?? asked.name);
  return !told || named.some((name) => !columns.has(name));
}

function refusalOf(table: CsvTable, reading: CsvReading): CsvRefusal | null {
  if (missingColumn(table, reading.columns)) return "missing-column";
  if (reading.columns.duration !== undefined && reading.durationUnit === undefined)
    return "unit-needed";
  return needsZone(table, reading) ? "time-zone-needed" : null;
}

/** The app id a cell holds: null for none, NaN for a text that is not one. */
function appIdIn(text: string): number | null {
  if (text.trim() === "") return null;
  const id = numberIn(text);
  return isAppId(id) ? id : Number.NaN;
}

/** Reads one row's cells by what they are; an empty one for a column nobody named. */
type Told = (what: keyof CsvColumns) => string;

const labels = (cell: Told) =>
  Object.fromEntries(
    (["name", "id", "device"] as const)
      .map((what) => [what, cell(what).trim()])
      .filter(([, text]) => text !== ""),
  );

function spanIn(cell: Told, instants: Instants, unit: number) {
  const start = instants(cell("start"));
  const lasted = Math.round(numberIn(cell("duration")) * unit);
  const end = cell("end") === "" ? start + lasted : instants(cell("end"));
  return { start, end, activeMs: cell("duration") === "" ? end - start : lasted };
}

function sessionIn(row: Row, reading: CsvReading, instants: Instants): PlannedSession | null {
  const { columns, account } = reading;
  const cell: Told = (what) => row(columns[what] ?? "");
  const span = spanIn(cell, instants, UNITS[reading.durationUnit ?? "milliseconds"]);
  const appId = appIdIn(cell("appId"));
  const wrong = [...Object.values(span), appId ?? 0].some(Number.isNaN);
  return wrong ? null : { appId, ...labels(cell), ...(account && { account }), ...span };
}

/**
 * A table of sessions as a plan. A row that does not read is left out and counted as malformed.
 * @since 0.3.0
 * @example
 * const plan = readCsvPlan(text, {
 *   origin: "my-notes",
 *   columns: { start: "Started", duration: "Minutes", name: "Game" },
 *   durationUnit: "minutes",
 *   timeZone: "America/Sao_Paulo",
 * });
 */
export function readCsvPlan(csv: string, reading: CsvReading): ImportPlan | CsvRefusal {
  const table = readCsv(csv);
  if (typeof table === "string") return table;
  const refused = refusalOf(table, reading);
  if (refused) return refused;
  const instants = instantsOf(reading);
  if (!instants) return "bad-time-zone";
  const read = table.rows.map((row) => sessionIn(row, reading, instants));
  const sessions = read.filter((each) => each !== null);
  return {
    origin: reading.origin,
    sessions,
    days: [],
    totals: [],
    leftOut: [{ reason: "malformed", count: read.length - sessions.length }],
  };
}
