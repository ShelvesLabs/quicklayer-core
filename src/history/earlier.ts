// Totals another source gave for a game without saying when it was played. They are no play of any
// day: kept apart from every session, the newest of each source, account and game.
import { isAppId, isHexId } from "../sessions/events";
import { type ImportPlan, isOrigin, MAX_TOTAL_MS, type PlannedTotal } from "./plan";
import { isObject } from "./records";
import { seconds, wholeMs } from "./units";

/**
 * A total another source gave for a game without saying when it was played.
 * @since 0.3.0
 */
export interface EarlierTime {
  /** The game's app id. */
  readonly appId: number;
  /** The game's name, when known. */
  readonly name?: string;
  /** The account it belongs to, when known. */
  readonly account?: string;
  /** The source it came from, as an opaque id. */
  readonly origin: string;
  /** The total, in ms; negative when the source took time back. */
  readonly activeMs: number;
  /** When the source gave it, in ms since the epoch. */
  readonly at: number;
}

const LAST_INSTANT = Date.UTC(2100, 0, 1);

const keyOf = (t: Pick<EarlierTime, "origin" | "appId" | "account">) =>
  `${t.origin}/${t.appId}/${t.account ?? "none"}`;

/** The newest of each source, account and game; of two given at once, the larger. */
export function newestTotals(totals: readonly EarlierTime[]): EarlierTime[] {
  const newest = new Map<string, EarlierTime>();
  for (const total of [...totals].sort((a, b) => a.at - b.at || a.activeMs - b.activeMs))
    newest.set(keyOf(total), total);
  return [...newest.values()].sort((a, b) => a.appId - b.appId || b.at - a.at);
}

type Held = ReadonlyMap<string, EarlierTime>;

const heldBy = (held: readonly EarlierTime[]): Held => new Map(held.map((t) => [keyOf(t), t]));

/** The totals given later than the history's. */
export function newerTotals(
  brought: readonly EarlierTime[],
  held: readonly EarlierTime[],
): EarlierTime[] {
  const here = heldBy(held);
  return newestTotals(brought).filter((t) => t.at > (here.get(keyOf(t))?.at ?? -1));
}

/** A plan's totals, those whose game is known. Of a plan that does not say when it was taken,
 *  one the history has as it is stays as it is. */
export function totalsOf(
  totals: readonly PlannedTotal[],
  { origin, takenAt }: Pick<ImportPlan, "origin" | "takenAt">,
  now: number,
  held: readonly EarlierTime[],
): EarlierTime[] {
  const at = Math.min(takenAt ?? now, now);
  const here = heldBy(held);
  const isSame = (t: EarlierTime) => here.get(keyOf(t))?.activeMs === t.activeMs;
  return totals
    .flatMap((total) => (total.appId === null ? [] : [{ ...total, appId: total.appId }]))
    .map(({ appId, name, account, activeMs }) => ({
      appId,
      ...(name && { name }),
      ...(account && { account }),
      origin,
      activeMs,
      at,
    }))
    .filter((t) => takenAt !== undefined || !isSame(t));
}

const isTotal = ({ activeMs }: Record<string, unknown>) =>
  Number.isSafeInteger(activeMs) && Math.abs(activeMs as number) <= MAX_TOTAL_MS;

const isAt = ({ at }: Record<string, unknown>) =>
  Number.isSafeInteger(at) && (at as number) >= 0 && (at as number) < LAST_INSTANT;

const isWhose = ({ appId, name, account }: Record<string, unknown>) =>
  isAppId(appId) &&
  (name === undefined || typeof name === "string") &&
  (account === undefined || isHexId(account));

/** True when `v` has the shape of a stored total. */
export const isEarlierTime = (v: unknown): v is EarlierTime =>
  isObject(v) && isWhose(v) && isOrigin(v.origin) && isTotal(v) && isAt(v);

/** A total as a history file carries it. */
export const earlierEntry = ({ at, activeMs, ...total }: EarlierTime) => ({
  id: keyOf(total),
  kind: "earlier",
  ...total,
  account: total.account ?? null,
  activeSeconds: seconds(activeMs),
  takenAt: new Date(at).toISOString(),
});

const givenAt = (v: unknown) =>
  typeof v === "string" && v.endsWith("Z") ? Date.parse(v) : Number.NaN;

/** A file's entry as a total, or null when a field does not check. */
export function readEarlier(entry: Record<string, unknown>): EarlierTime | null {
  const { appId, name, account, origin, activeSeconds, takenAt } = entry;
  const total = {
    appId,
    ...(name !== undefined && { name }),
    ...(account !== null && { account }),
    origin,
    activeMs: wholeMs(activeSeconds),
    at: givenAt(takenAt),
  };
  return isEarlierTime(total) && entry.id === keyOf(total) ? total : null;
}
