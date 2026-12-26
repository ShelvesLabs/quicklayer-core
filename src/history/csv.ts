// CSV as spreadsheets write and read it: quoted cells, a separator told by the header, and text
// that no spreadsheet takes for a formula.

/** The most text a CSV is read from. */
export const CSV_LIMIT_CHARS = 16 * 1024 * 1024;
/** The most rows a CSV is read to: what one import may hold. */
export const CSV_LIMIT_ROWS = 50_000;
/** Cells past it are no column of ours. */
const MAX_CELLS = 256;

/**
 * Why a CSV is not read at all: over 16 Mi characters, or over 50,000 rows.
 * @since 0.3.0
 */
export type CsvLimit = "too-large" | "too-many";

export type Cell = string | number | boolean | undefined;

// A spreadsheet that splits on another separator, or reads no quotes, starts a cell inside our
// text: after any separator or line break, the text may be a formula as much as at its start.
const CELL_START = /(?<=^|[,;\t\r\n])(?=['" ]*[=+\-@\t\r\n])/g;
const GUARD = /(?<=^|[,;\t\r\n])'(?=['" ]*[=+\-@\t\r\n])/g;

/** Text a spreadsheet would run gets an apostrophe in front, and one more when it had some. */
const guarded = (text: string) => text.replaceAll(CELL_START, "'");

/** The text as it was before `guarded`. */
export const unguarded = (text: string) => text.replaceAll(GUARD, "");

const quoted = (text: string) =>
  /[",;\t\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;

function cellText(cell: Cell): string {
  if (typeof cell === "string") return quoted(guarded(cell));
  return cell === undefined || cell === false ? "" : String(cell);
}

/** A table as CSV; what is unknown or false is an empty cell. */
export const csvText = (rows: readonly (readonly Cell[])[]): string =>
  rows.map((row) => `${row.map(cellText).join(",")}\r\n`).join("");

const SEPARATORS = [",", ";", "\t"] as const;

/** The separator the first line has most of, out of its quoted cells. */
function separatorOf(text: string): string {
  const line = (/^[^\r\n]*/.exec(text)?.[0] ?? "").replaceAll(/"[^"]*"/g, "");
  const count = (separator: string) => line.split(separator).length;
  return SEPARATORS.reduce((best, each) => (count(each) > count(best) ? each : best));
}

/** Where the quote opened at `at` closes, a doubled one being part of the text; -1 for never. */
function closingQuote(text: string, at: number): number {
  let end = text.indexOf('"', at + 1);
  while (end >= 0 && text[end + 1] === '"') end = text.indexOf('"', end + 2);
  return end;
}

/** Reads cells one after another; a quote that does not close its cell is plain text. */
class Cells {
  private at = 0;
  private readonly plain: RegExp;

  constructor(
    private readonly text: string,
    private readonly separator: string,
  ) {
    this.plain = new RegExp(`[^${separator}\\r\\n]*`, "y");
  }

  get done(): boolean {
    return this.at >= this.text.length;
  }

  row(): string[] {
    const cells = [this.cell()];
    while (this.text[this.at] === this.separator) {
      this.at++;
      const cell = this.cell();
      if (cells.length < MAX_CELLS) cells.push(cell);
    }
    while (this.text[this.at] === "\r" || this.text[this.at] === "\n") this.at++;
    return cells;
  }

  private cell(): string {
    return (this.text[this.at] === '"' ? this.quoted() : null) ?? this.bare();
  }

  private quoted(): string | null {
    const [from, end] = [this.at + 1, closingQuote(this.text, this.at)];
    if (end < 0 || !this.breaksAt(end + 1)) return null;
    this.at = end + 1;
    return this.text.slice(from, end).replaceAll('""', '"');
  }

  private breaksAt(at: number): boolean {
    const next = this.text[at];
    return next === undefined || next === this.separator || next === "\r" || next === "\n";
  }

  private bare(): string {
    this.plain.lastIndex = this.at;
    const text = this.plain.exec(this.text)?.[0] ?? "";
    this.at += text.length;
    return text;
  }
}

/** A row's cells by the name of their column: empty for one it does not have. */
export type Row = (column: string) => string;

export interface CsvTable {
  readonly columns: ReadonlySet<string>;
  readonly rows: readonly Row[];
}

/** The rows that hold something, the header among them; one more than the limit when over it. */
function linesOf(cells: Cells): string[][] {
  const lines: string[][] = [];
  while (!cells.done && lines.length <= CSV_LIMIT_ROWS + 1) lines.push(cells.row());
  return lines;
}

const bodyOf = (text: string) => text.replace(/^\uFEFF/, "").replace(/^[\r\n]+/, "");
const nameOf = (cell: string) => cell.trim();

/** The columns a CSV's first row names, whatever its size: no header is longer than this reads. */
export function columnsOf(text: string): ReadonlySet<string> {
  const start = bodyOf(text.slice(0, 65_536));
  return new Set(new Cells(start, separatorOf(start)).row().map(nameOf));
}

/** A CSV's rows under its header, blank ones aside, or the limit it is over. */
export function readCsv(text: string): CsvTable | CsvLimit {
  if (text.length > CSV_LIMIT_CHARS) return "too-large";
  const body = bodyOf(text);
  const lines = linesOf(new Cells(body, separatorOf(body)));
  if (lines.length > CSV_LIMIT_ROWS + 1) return "too-many";
  const [header = [], ...rows] = lines;
  const places = new Map(header.map((name, at) => [nameOf(name), at]));
  places.delete("");
  return {
    columns: new Set(places.keys()),
    rows: rows
      .filter((row) => row.some((cell) => cell.trim() !== ""))
      .map((row) => (column) => row[places.get(column) ?? -1] ?? ""),
  };
}
