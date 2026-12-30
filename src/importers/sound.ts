// A file's rows checked before anything is made of them. Nobody vouches for a file: a row that
// does not check is counted as not understood, and the others go on.
import { plainName } from "./names";
import type { RowGame, RowSession, RowTotal, SourceRows } from "./rows";

const isText = (v: unknown) => v === undefined || typeof v === "string";
const isInstant = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;

const hasStart = (row: RowSession) =>
  row.start === undefined ? typeof row.localStart === "string" : isInstant(row.start);

const isSession = (row: RowSession) =>
  Number.isSafeInteger(row.activeMs) &&
  row.activeMs > 0 &&
  hasStart(row) &&
  isText(row.id) &&
  isText(row.device);

const isTotal = (row: RowTotal) => Number.isSafeInteger(row.activeMs);

/** A game with its name made safe to show, and a number only where the file gave one. */
function gameOf({ key, name, appId }: RowGame): RowGame {
  const shown = typeof name === "string" ? plainName(name) : "";
  return {
    key,
    ...(shown && { name: shown }),
    ...(typeof appId === "number" && { appId }),
  };
}

/** The rows that check, with the ones that do not counted among the not understood. */
export function sound(rows: SourceRows): SourceRows {
  const games = rows.games.filter((game) => typeof game.key === "string").map(gameOf);
  const known = new Set(games.map((game) => game.key));
  const ofAGame = (row: { readonly game: string }) => known.has(row.game);
  const sessions = rows.sessions.filter((row) => ofAGame(row) && isSession(row));
  const totals = rows.totals.filter((row) => ofAGame(row) && isTotal(row));
  const dropped = rows.sessions.length - sessions.length + rows.totals.length - totals.length;
  return { ...rows, games, sessions, totals, malformed: rows.malformed + dropped };
}
