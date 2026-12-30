// The history as tables for a spreadsheet. The sessions' table reads back; the others are totals.
import { DAY } from "../shared/time";
import { type Cell, columnsOf, type CsvLimit, csvText, readCsv, type Row, unguarded } from "./csv";
import { type ExportInput, sessionEntries } from "./export";
import { entriesOf, type ExportFile } from "./import";
import { type DailyAggregate, foldIntoDaily } from "./records";
import { correctedIds } from "./corrections";
import { seconds } from "./units";

/**
 * The tables an export writes: the sessions kept whole, and the totals by game, by game and local
 * day, and by device, over everything the history holds.
 * @since 0.3.0
 */
export type CsvTableName = "sessions" | "games" | "days" | "devices";

type Entry = Readonly<Record<string, unknown>>;

const instant = (ms: number) => new Date(ms).toISOString();

/** Where a session's column lives in its export entry. */
interface Column {
  readonly name: string;
  readonly of: (entry: Entry) => unknown;
  /** The field it reads back into, and what its text stands for. */
  readonly field?: string;
  readonly value?: (cell: string) => unknown;
}

const text = (cell: string) => unguarded(cell) || undefined;
// Anything but a plain number stays text, which no number field takes.
const number = (cell: string) => (/^\d+(\.\d+)?$/.test(cell) ? Number(cell) : cell || undefined);
const yes = (cell: string) => (cell.toLowerCase() === "true" ? true : cell || undefined);

const column = (name: string, field: string, value: (cell: string) => unknown): Column => ({
  name,
  field,
  value,
  of: (e) => e[field],
});

const marksOf = (e: Entry) => (e.marks as readonly string[] | undefined) ?? [];
const markColumn = (mark: string): Column => ({
  name: mark.replaceAll("-", "_"),
  of: (e) => marksOf(e).includes(mark),
});
const batteryColumn = (name: string, field: string): Column => ({
  name,
  of: (e) => (e.battery as Entry | undefined)?.[field],
});

const MARKS = ["start-uncertain", "end-uncertain", "sleep-uncertain", "capped", "clock-adjusted"];
const BATTERY = [
  ["battery_state", "state", text],
  ["battery_from", "from", number],
  ["battery_to", "to", number],
  ["battery_used", "used", number],
  ["battery_used_seconds", "usedSeconds", number],
  ["battery_unplugged", "unplugged", yes],
] as const;

const SESSION_COLUMNS: readonly Column[] = [
  column("id", "id", text),
  column("app_id", "appId", number),
  column("name", "name", text),
  column("account", "account", (cell) => cell || null),
  { name: "device", of: (e) => (e.id as string).slice(0, 32) },
  column("start", "start", text),
  column("end", "end", text),
  column("active_seconds", "activeSeconds", number),
  column("observed_seconds", "observedSeconds", number),
  column("idle_seconds", "idleSeconds", number),
  column("uncertain_seconds", "uncertainSeconds", number),
  column("source", "source", text),
  column("corrected_at", "correctedAt", text),
  column("interruptions", "interruptions", number),
  column("restarts", "restarts", number),
  column("resumed", "resumed", yes),
  column("end_reason", "endReason", text),
  ...MARKS.map(markColumn),
  ...BATTERY.map(([name, field]) => batteryColumn(name, field)),
  column("origin", "origin", text),
  column("play", "play", number),
];

const cellOf = (value: unknown): Cell => (value === null ? undefined : (value as Cell));

function sessionsTable(input: ExportInput): Cell[][] {
  return sessionEntries(input.view).map((entry) =>
    SESSION_COLUMNS.map((each) => cellOf(each.of(entry))),
  );
}

/** Every game's day on every device: the folded ones and those of the sessions kept whole. */
function daysOf({ view, tzOffsetMin }: ExportInput): DailyAggregate[] {
  const closed = view.sessions.filter((s) => s.endReason !== "open");
  return foldIntoDaily(view.daily, closed, view.device, tzOffsetMin, correctedIds(closed));
}

function groups(days: readonly DailyAggregate[], key: "appId" | "device"): DailyAggregate[][] {
  const by = new Map<unknown, DailyAggregate[]>();
  for (const day of days) {
    const group = by.get(day[key]);
    if (group) group.push(day);
    else by.set(day[key], [day]);
  }
  return [...by.values()];
}

const sum = (days: readonly DailyAggregate[], of: (d: DailyAggregate) => number) =>
  days.reduce((total, d) => total + of(d), 0);

const distinct = (days: readonly DailyAggregate[], key: "appId" | "day") =>
  new Set(days.map((d) => d[key])).size;

const TOTALS = [
  "sessions",
  "active_seconds",
  "days",
  "corrected_sessions",
  "first_start",
  "last_end",
];

const totalsOf = (days: readonly DailyAggregate[]): Cell[] => [
  sum(days, (d) => d.sessions),
  seconds(sum(days, (d) => d.activeMs)),
  distinct(days, "day"),
  sum(days, (d) => d.corrected ?? 0),
  instant(days.reduce((first, d) => Math.min(first, d.start), Number.POSITIVE_INFINITY)),
  instant(days.reduce((last, d) => Math.max(last, d.end), 0)),
];

const nameIn = (days: readonly DailyAggregate[]) => days.filter((d) => d.name).at(-1)?.name;

const gamesTable = (input: ExportInput): Cell[][] =>
  groups(daysOf(input), "appId").map((days) => [days[0].appId, nameIn(days), ...totalsOf(days)]);

const devicesTable = (input: ExportInput): Cell[][] =>
  groups(daysOf(input), "device").map((days) => [
    days[0].device,
    days[0].device === input.view.device,
    days[0].origin,
    distinct(days, "appId"),
    ...totalsOf(days),
  ]);

const daysTable = (input: ExportInput): Cell[][] =>
  daysOf(input).map((d) => [
    instant(d.day * DAY).slice(0, 10),
    d.appId,
    d.name,
    d.account,
    d.device,
    d.origin,
    d.sessions,
    seconds(d.activeMs),
    seconds(d.longestMs),
    d.continued,
    d.corrected ?? 0,
    instant(d.start),
    instant(d.end),
  ]);

const DAY_COLUMNS = [
  ...["day", "app_id", "name", "account", "device", "origin", "sessions", "active_seconds"],
  ...["longest_seconds", "continued", "corrected_sessions", "first_start", "last_end"],
];

const TABLES: Record<CsvTableName, readonly [readonly string[], (input: ExportInput) => Cell[][]]> =
  {
    sessions: [SESSION_COLUMNS.map((each) => each.name), sessionsTable],
    games: [["app_id", "name", ...TOTALS], gamesTable],
    days: [DAY_COLUMNS, daysTable],
    devices: [["device", "this_device", "origin", "games", ...TOTALS], devicesTable],
  };

/**
 * One table of the history as CSV: instants in UTC, times in whole seconds, a blank cell for what
 * is unknown or does not apply. A text that starts as a formula does gets an apostrophe in front.
 * @since 0.3.0
 */
export function exportCsv(input: ExportInput, table: CsvTableName): string {
  const [header, rows] = TABLES[table];
  return csvText([header, ...rows(input)]);
}

const REQUIRED = ["id", "app_id", "start", "end", "active_seconds", "observed_seconds", "source"];

function batteryIn(row: Row): Entry | undefined {
  const cells = BATTERY.map(([name, field, value]) => [field, value(row(name))] as const);
  const known = cells.filter(([, value]) => value !== undefined);
  return known.length > 0 ? Object.fromEntries(known) : undefined;
}

/** A row as the entry of an export file: the same checks read both. */
function entryIn(row: Row): Entry {
  const fields = SESSION_COLUMNS.flatMap(({ name, field, value }) =>
    field && value ? [[field, value(row(name))]] : [],
  );
  const marks = MARKS.filter((mark) => yes(row(mark.replaceAll("-", "_"))) === true);
  return { kind: "session", ...Object.fromEntries(fields), marks, battery: batteryIn(row) };
}

/**
 * The sessions of a table `exportCsv` wrote, even saved again by a spreadsheet; the limit it is
 * over; or null when the text is not one. A row that does not check is skipped and counted.
 * @since 0.3.0
 */
export function readSessionsCsv(csv: string): ExportFile | CsvLimit | null {
  const columns = columnsOf(csv);
  if (!REQUIRED.every((name) => columns.has(name))) return null;
  const table = readCsv(csv);
  return typeof table === "string" ? table : entriesOf(table.rows.map(entryIn));
}
