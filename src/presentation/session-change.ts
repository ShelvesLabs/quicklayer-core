// What the dialogs that change sessions share: what they read, what they ask of the engine, how a
// session and a refusal read, and what they tell the page once the change is made.
import {
  type Calendar,
  type Engine,
  localDay,
  MAX_CORRECTION_MS,
  type RevisionOutcome,
  type Session,
} from "../index";
import type { PresentationKey } from "./catalogs";
import type { ShownHistory } from "./stats-reader";
import { momentText, timePlayedText, timeText, type Writing } from "./stats-text";

/** The engine's part that changes sessions. */
export type ChangeEngine = Pick<Engine, "revise" | "previewRevision" | "removeForGood">;

/** What a change did, for the notice that offers to take it back. */
export interface Changed {
  readonly title: string;
  readonly body?: string;
  /** What it was done to, for the undo's notice; the body, when left out. */
  readonly about?: string;
  /** The revision an undo takes back; none when nothing does. */
  readonly revision?: string;
  /** Set when it tells of something that was not done. */
  readonly failed?: boolean;
}

/** What a dialog over sessions works with. */
export interface Changing {
  readonly engine: ChangeEngine;
  readonly history: ShownHistory;
  readonly calendar: Calendar;
  readonly writing: Writing;
  /** The days sessions are kept whole. */
  readonly retentionDays: number;
  readonly named: (game: { readonly appId: number; readonly name?: string }) => string;
  /** Tells the page what was done, after the dialog closed. */
  readonly onChanged: (change: Changed) => void;
}

/** Why a change was not made: the history refused it, or its storage did not take it. */
export type Refusal = Extract<RevisionOutcome, { readonly ok: false }>["reason"] | "unsaved";

const UNSAVED = { ok: false, reason: "unsaved" } as const;

/** Makes a change and gives what became of it, a write that failed included. */
export const revised = (engine: ChangeEngine, ...asked: Parameters<ChangeEngine["revise"]>) =>
  engine.revise(...asked).catch(() => UNSAVED);

/** When a session started and how long it was played: `Mon, Dec 21, 9:10 PM, 58 min`. */
export const sessionLine = (session: Session, { t, tag }: Writing) =>
  `${momentText(session.start, tag)}, ${timePlayedText(session.activeMs, t)}`;

/** Two times of a day, as a sentence says them. */
export const hoursText = (from: number, to: number, { t, tag }: Writing) =>
  t("stats.session.hours", { from: timeText(from, tag), to: timeText(to, tag) });

/** The hours of a session, with the day of each when it goes on past the one it starts on. */
export function spanText(from: number, to: number, writing: Writing, calendar: Calendar): string {
  if (localDay(from, calendar) === localDay(to, calendar)) return hoursText(from, to, writing);
  const { t, tag } = writing;
  return t("stats.session.days", { from: momentText(from, tag), to: momentText(to, tag) });
}

/** A session nobody captured, which the user wrote. */
export const isAdded = ({ corrected, revised }: Session) =>
  corrected?.observedMs === 0 && revised !== undefined;

/** The session as it was captured, before any change. */
export const observedOf = (session: Session, history: ShownHistory) =>
  history.revised?.observed.find(({ id }) => id === session.id) ?? session;

const overlaps = (a: Session, from: number, to: number) => a.start < to && a.end > from;

/** The game's other session on the same device in those hours, still going on or not, which
 *  refuses a change. */
export function sessionInTheWay(
  history: ShownHistory,
  session: Pick<Session, "id" | "appId" | "device">,
  from: number,
  to: number,
): Session | undefined {
  const device = session.device ?? history.device;
  return [...history.sessions, ...history.open].find(
    (other) =>
      other.id !== session.id &&
      other.appId === session.appId &&
      (other.device ?? history.device) === device &&
      overlaps(other, from, to),
  );
}

const REFUSALS: Record<Refusal, readonly [PresentationKey, PresentationKey]> = {
  unknown: ["stats.refusal.unknown", "stats.refusal.unknown-body"],
  open: ["stats.refusal.open", "stats.refusal.open-body"],
  folded: ["stats.refusal.too-old", "stats.refusal.too-old-body"],
  "too-old": ["stats.refusal.too-old", "stats.refusal.too-old-body"],
  "bad-game": ["stats.refusal.bad-game", "stats.refusal.bad-game-body"],
  "bad-time": ["stats.refusal.bad-time", "stats.refusal.bad-time-body"],
  "too-long": ["stats.refusal.too-long", "stats.refusal.too-long-body"],
  future: ["stats.refusal.future", "stats.refusal.future-body"],
  crosses: ["stats.refusal.crosses", "stats.refusal.crosses-body"],
  unlike: ["stats.refusal.unlike", "stats.refusal.unlike-body"],
  unsaved: ["stats.refusal.unsaved", "stats.refusal.unsaved-body"],
  "read-only": ["stats.refusal.read-only", "stats.refusal.read-only-body"],
  "no-restore-point": ["stats.refusal.no-restore-point", "stats.refusal.no-restore-point-body"],
};

/** What to do about a refusal; hours a game still running takes have only the time before it. */
const bodyOf = (reason: Refusal, inTheWay?: Session): PresentationKey =>
  reason === "crosses" && inTheWay?.endReason === "open"
    ? "stats.refusal.crosses-open-body"
    : REFUSALS[reason][1];

/** A refusal's title and what to do about it; `inTheWay` is the session a crossing one met. */
export function refusalText(
  reason: Refusal,
  { writing, retentionDays, named }: Pick<Changing, "writing" | "retentionDays" | "named">,
  inTheWay?: Session,
): { readonly title: string; readonly body: string } {
  const { t, tag } = writing;
  return {
    title: t(REFUSALS[reason][0]),
    body: t(bodyOf(reason, inTheWay), {
      count: retentionDays,
      duration: timePlayedText(MAX_CORRECTION_MS, t),
      game: inTheWay ? named(inTheWay) : "",
      from: inTheWay ? timeText(inTheWay.start, tag) : "",
      to: inTheWay ? timeText(inTheWay.end, tag) : "",
    }),
  };
}

/** The games running at the same time as a change, named once each. */
export function crossingGames(
  ids: readonly string[],
  { history, named }: Pick<Changing, "history" | "named">,
): string[] {
  const crossed = [...history.sessions, ...history.open].filter(({ id }) => ids.includes(id));
  return [...new Set(crossed.map(named))];
}
