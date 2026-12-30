// Rows of play as the sources keep them: one row for each stretch played, with the user's changes
// to a game's total as rows of their own, and lists beside them that say more of each game.
import { isoInstants } from "../history/instants";
import { isObject } from "../history/records";
import { SECOND } from "../shared/time";
import type { ImportRefusal } from "./importer";
import { type ImportNote, namedNote } from "./notes";
import type { KnownTables } from "./recognition";
import type { RowSession, RowTotal, SourceRows, UnknownRows } from "./rows";

export type Item = Readonly<Record<string, unknown>>;

const itemsOf = (list: readonly unknown[]): Item[] => list.filter(isObject);

export const textOf = (v: unknown) =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;

/** A game's number as the file writes it, in decimal; null for anything else. */
function gameOf(v: unknown): string | null {
  const text = typeof v === "number" ? String(v) : v;
  if (typeof text !== "string" || !/^\d{1,20}$/.test(text)) return null;
  return text.replace(/^0+(?=\d)/, "");
}

/** Seconds, with or without a fraction, as ms; null for what is no number. */
const msOf = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? Math.round(v * SECOND) : null;

/** A row's start: the instant where it has one, else the local time it was written with. */
function startOf(row: Item): Pick<RowSession, "start" | "localStart"> | null {
  const utc = row.started_at_utc ?? null;
  if (utc !== null) return Number.isSafeInteger(utc) ? { start: (utc as number) * SECOND } : null;
  return typeof row.date_time === "string" ? { localStart: row.date_time } : null;
}

function sessionOf(row: Item, game: string): RowSession | null {
  const start = startOf(row);
  const activeMs = msOf(row.duration) ?? 0;
  if (!start || activeMs <= 0) return null;
  const [id, device] = [textOf(row.session_id), textOf(row.device_id)];
  return { game, ...(id && { id }), ...(device && { device }), ...start, activeMs };
}

/** A change to a game's total: the row's time is the difference, and its date is when the change
 *  was made, not when anything was played. */
function totalOf(row: Item, game: string): RowTotal | null {
  const activeMs = msOf(row.duration);
  return activeMs === null ? null : { game, activeMs };
}

/**
 * What a row marked with a text the importer does not know is: a kind of entry left out and
 * counted (`unknown`), or one more change to the game's total (`total`).
 */
export type OtherMark = "unknown" | "total";

const CHANGED = "manually-changed";

/** What the rows of play hold, taken one at a time. */
class Taken {
  readonly sessions: RowSession[] = [];
  readonly totals: RowTotal[] = [];
  /** The games with play, each with the first name a row gave it. */
  readonly names = new Map<string, string | undefined>();
  malformed = 0;
  unknown: UnknownRows = { count: 0, activeMs: 0 };

  constructor(private readonly other: OtherMark) {}

  take(row: unknown): void {
    const game = isObject(row) ? gameOf(row.game_id) : null;
    if (!isObject(row) || game === null || !this.kept(row, game)) this.malformed += 1;
  }

  /** Keeps a row by its mark; false for one that does not read. The mark's own text is never
   *  kept: it may be a path of the device it was written on. */
  private kept(row: Item, game: string): boolean {
    const mark = row.migrated ?? null;
    if (mark === null) return this.keep(this.sessions, sessionOf(row, game), row);
    if (mark === CHANGED || this.other === "total")
      return this.keep(this.totals, totalOf(row, game), row);
    const { count, activeMs } = this.unknown;
    this.unknown = { count: count + 1, activeMs: activeMs + Math.max(0, msOf(row.duration) ?? 0) };
    return true;
  }

  private keep<T extends { readonly game: string }>(list: T[], read: T | null, row: Item) {
    if (!read) return false;
    list.push(read);
    this.names.set(read.game, this.names.get(read.game) ?? textOf(row.game_name));
    return true;
  }
}

/** The games a list is about, by one of its keys. */
const gamesIn = (list: readonly unknown[], key: string): string[] =>
  itemsOf(list).flatMap((item) => gameOf(item[key]) ?? []);

const HIDES: readonly unknown[] = ["hidden", "ignore"];
const RULES: readonly unknown[] = ["pause", ...HIDES];
const DONE: readonly unknown[] = [true, 1];

/** The lists of one file: its rows of play and what it says of each game beside them. */
export interface Parts {
  readonly rows: readonly unknown[];
  readonly names: readonly unknown[];
  readonly rules: readonly unknown[];
  readonly groups: readonly unknown[];
  readonly finished: readonly unknown[];
}

/** What the program keeps beside the play, which no import carries. */
function notesOf(parts: Parts, taken: Taken, nameOf: (game: string) => string): ImportNote[] {
  const named = (games: readonly string[]) => [...new Set(games)].map(nameOf);
  const grouped = ["parent_game_id", "child_game_id"].flatMap((key) => gamesIn(parts.groups, key));
  const ruled = itemsOf(parts.rules).filter((rule) => RULES.includes(rule.status));
  const hidden = ruled.filter((rule) => HIDES.includes(rule.status));
  const finished = itemsOf(parts.finished).filter((game) => DONE.includes(game.finished));
  const withPlay = (games: readonly string[]) => games.filter((game) => taken.names.has(game));
  return [
    ...namedNote("groups", named(grouped)),
    ...namedNote("rules", named(gamesIn(ruled, "game_id"))),
    ...namedNote("finished", named(gamesIn(finished, "game_id"))),
    ...namedNote("hidden-there", named(withPlay(gamesIn(hidden, "game_id")))),
  ];
}

const instantOf = isoInstants(() => 0);

/** When a file was made and whose play it is, as the file writes them. */
export interface Head {
  readonly madeAt: unknown;
  readonly account: unknown;
}

function headOf({ madeAt, account }: Head): Pick<SourceRows, "takenAt" | "account"> {
  const takenAt = instantOf(textOf(madeAt) ?? "");
  const number = textOf(account);
  return {
    ...(!Number.isNaN(takenAt) && { takenAt }),
    ...(number && /^\d+$/.test(number) && { account: number }),
  };
}

/** Everything the lists of one file hold. */
export function rowsOf(parts: Parts, head: Head, other: OtherMark): SourceRows {
  const taken = new Taken(other);
  for (const row of parts.rows) taken.take(row);
  const listed = new Map(
    itemsOf(parts.names).map((game) => [gameOf(game.game_id), textOf(game.name)]),
  );
  const nameOf = (game: string) => taken.names.get(game) ?? listed.get(game);
  return {
    ...headOf(head),
    games: [...taken.names.keys()].map((key) => ({ key, name: nameOf(key), appId: Number(key) })),
    sessions: taken.sessions,
    totals: taken.totals,
    malformed: taken.malformed,
    unknown: taken.unknown,
    // A game with no name shows its number.
    notes: notesOf(parts, taken, (game) => nameOf(game) ?? game),
  };
}

/** The same from a database's tables; one with no table of play lacks a part. */
export function tableRows(
  { tables }: KnownTables,
  head: Head,
  other: OtherMark,
): SourceRows | ImportRefusal {
  const rows = tables.play_time;
  if (!rows) return "damaged";
  const parts: Parts = {
    rows,
    names: tables.game_dict ?? [],
    rules: tables.game_tracking_status ?? [],
    groups: tables.game_association ?? [],
    finished: tables.game_finished ?? [],
  };
  return rowsOf(parts, head, other);
}
