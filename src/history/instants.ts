// Instants as a file writes them, read into ms since the epoch: NaN for what is not one.
import { DAY, HOUR, MINUTE, SECOND } from "../shared/time";

const DATE =
  /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d)(?:[.,](\d{1,3})\d*)?)?\s?(Z|[+-]\d\d:?\d\d)?$/i;

const partsIn = (text: string) => DATE.exec(text.trim())?.slice(1) ?? null;

/** Whether the text is a date that names no time zone. */
export const lacksZone = (text: string) => {
  const parts = partsIn(text);
  return parts !== null && parts[7] === undefined;
};

/** A time zone's offset from UTC at an instant, in ms, east positive. */
export type Offset = (utc: number) => number;

function clockAt(format: Intl.DateTimeFormat, utc: number): number {
  const part = Object.fromEntries(format.formatToParts(utc).map((p) => [p.type, Number(p.value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
}

/** The offsets of an IANA time zone, or null when it is not one. */
export function offsetsOf(timeZone: string): Offset | null {
  const numeric = { year: "numeric", month: "numeric", day: "numeric" } as const;
  const clock = { hour: "numeric", minute: "numeric", second: "numeric" } as const;
  const options = { ...numeric, ...clock, hourCycle: "h23", timeZone } as const;
  try {
    const format = new Intl.DateTimeFormat("en-US", options);
    return (utc) => clockAt(format, utc) - Math.floor(utc / SECOND) * SECOND;
  } catch {
    return null;
  }
}

/**
 * The instant a zone's clock showed `local`. An hour the clock went through twice is the first of
 * the two; one it jumped over is read by the clock before the jump.
 */
export function zoned(local: number, offset: Offset): number {
  const [before, after] = [offset(local - DAY), offset(local + DAY)];
  if (before === after) return local - before;
  const showed = [before, after].find((shift) => offset(local - shift) === shift);
  return local - (showed ?? before);
}

/** A written offset in ms, or NaN for one no clock has. */
function written(zone: string): number {
  if (zone.toUpperCase() === "Z") return 0;
  const [hours, minutes] = [Number(zone.slice(1, 3)), Number(zone.slice(-2))];
  if (hours > 14 || minutes > 59) return Number.NaN;
  return (zone[0] === "-" ? -1 : 1) * (hours * HOUR + minutes * MINUTE);
}

/** The written clock as if in UTC, or NaN for a date no calendar has. */
function clockIn(parts: readonly string[]): number {
  const [year, month, day, hour, minute, second] = parts
    .slice(0, 6)
    .map((part) => Number(part ?? 0));
  const at = Date.UTC(year, month - 1, day, hour, minute, second);
  const shown = new Date(at).toISOString().slice(0, 16);
  const same = shown === `${parts.slice(0, 3).join("-")}T${parts.slice(3, 5).join(":")}`;
  return same ? at + Number((parts[6] ?? "").padEnd(3, "0")) : Number.NaN;
}

/** Reads ISO 8601 dates; `offset` is for those that name no time zone. */
export function isoInstants(offset: Offset): (text: string) => number {
  const placed = (local: number, zone: string | undefined) =>
    zone ? local - written(zone) : zoned(local, offset);
  return (text) => {
    const parts = partsIn(text);
    const local = parts ? clockIn(parts) : Number.NaN;
    return Number.isNaN(local) ? local : placed(local, parts?.[7]);
  };
}
