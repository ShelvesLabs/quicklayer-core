// The notices follow the engine's read model and nothing else: no timer of their own, so the
// session length and the battery come at the next change after they are due.
import type { Engine } from "../engine/engine";
import { NATIVE_CONSENT, NATIVE_MASTER } from "../native/native";
import type { BatteryReading, Session } from "../sessions/sessions";
import { MINUTE } from "../shared/time";
import type { CurrentSession } from "../stats/summary";

/** What a notice is about. */
export type NoticeKind = "duration" | "battery" | "summary" | "save-failed";

/** Every kind, in the order the settings list them. */
export const NOTICE_KINDS: readonly NoticeKind[] = [
  "duration",
  "battery",
  "summary",
  "save-failed",
];

/** One notice to show: its kind and the facts its text needs. */
export type Notice =
  | {
      readonly kind: "duration";
      readonly appId: number;
      readonly name?: string;
      readonly activeMs: number;
    }
  | {
      readonly kind: "battery";
      readonly appId: number;
      readonly name?: string;
      readonly level: number;
    }
  | {
      readonly kind: "summary";
      readonly appId: number;
      readonly name?: string;
      readonly activeMs: number;
      /** The game's active time this week, this session included. */
      readonly weekMs: number;
    }
  | { readonly kind: "save-failed" };

/** Where an edition shows a notice: its host's toast, or the client's own notifications. */
export interface NoticePort {
  /** Shows the notice; the edition decides how. */
  notify(notice: Notice): void;
}

/** Which notices are on, with the length and the battery level the user chose. */
export interface NoticeRules {
  /** The kinds turned on. */
  readonly kinds: ReadonlySet<NoticeKind>;
  /** The session length that triggers the duration notice, in ms. */
  readonly afterMs: number;
  /** In percent. */
  readonly batteryBelow: number;
}

/** Each kind's own switch among the declared settings. */
export const NOTICE_SWITCH: Readonly<Record<NoticeKind, string>> = {
  duration: "noticeDuration",
  battery: "noticeBattery",
  summary: "noticeSummary",
  "save-failed": "noticeSaveFailed",
};

function within(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && value >= min && value <= max ? value : fallback;
}

/** The id of the setting that turns every notice on or off. */
export const NOTICES_SWITCH = "showNotices";

/** A stored switch that, with the native integrations' master and their `notices` consent, says
 *  the notices are on; only `carryNotices` reads it. */
export const NATIVE_NOTICES = "nativeNotices";

/** The notices the declared settings turn on; null while they are off. */
export function noticeRules(values: Readonly<Record<string, unknown>>): NoticeRules | null {
  if (values[NOTICES_SWITCH] !== true) return null;
  return {
    kinds: new Set(NOTICE_KINDS.filter((kind) => values[NOTICE_SWITCH[kind]] === true)),
    afterMs: within(values.noticeDurationMinutes, 15, 240, 60) * MINUTE,
    batteryBelow: within(values.noticeBatteryLevel, 5, 50, 20),
  };
}

/** The settings `carryNotices` reads and writes. */
export interface NoticeSettings {
  get(): Readonly<Record<string, unknown>>;
  set(id: string, value: boolean): unknown;
}

const storedOn = (values: Readonly<Record<string, unknown>>) =>
  values[NATIVE_MASTER] === true &&
  values[NATIVE_NOTICES] === true &&
  String(values[NATIVE_CONSENT] ?? "")
    .split(",")
    .some((id) => id.trim() === "notices");

/**
 * Turns the notices on where the stored `nativeNotices` switch, the master and the `notices`
 * consent say they are, and clears that switch so a later choice stays. Call it once as the
 * settings load.
 *
 * @returns Whether it turned them on.
 */
export function carryNotices(settings: NoticeSettings): boolean {
  const values = settings.get();
  if (values[NATIVE_NOTICES] !== true) return false;
  const carried = storedOn(values);
  if (carried) settings.set(NOTICES_SWITCH, true);
  settings.set(NATIVE_NOTICES, false);
  return carried;
}

/** The part of the engine the notices read. */
export type NoticeEngine = Pick<Engine, "state" | "current" | "detail" | "summary" | "historyView">;

type RunningKind = "duration" | "battery";

type Due = (engine: NoticeEngine, current: CurrentSession, rules: NoticeRules) => Notice | null;

function runningBattery(engine: NoticeEngine, current: CurrentSession): BatteryReading | undefined {
  return engine.detail(current.appId, "today").sessions.find((s) => s.start === current.start)
    ?.battery;
}

/** The level while the device runs on battery, also after it charged and was unplugged. */
function batteryLevel(engine: NoticeEngine, current: CurrentSession): number | null {
  const battery = runningBattery(engine, current);
  return battery?.state === "discharge" || battery?.unplugged ? battery.to : null;
}

/** On the charger the low battery notice may come again, once the device is unplugged. */
function rearmOnPower(f: Followed, current: CurrentSession): void {
  const battery = runningBattery(f.engine, current);
  if (battery?.state === "charge" && !battery.unplugged) f.given.delete("battery");
}

const DUE: Readonly<Record<RunningKind, Due>> = {
  duration: (_engine, current, rules) =>
    current.activeMs >= rules.afterMs
      ? { kind: "duration", appId: current.appId, name: current.name, activeMs: current.activeMs }
      : null,
  battery(engine, current, rules) {
    const level = batteryLevel(engine, current);
    return level !== null && level <= rules.batteryBelow
      ? { kind: "battery", appId: current.appId, name: current.name, level }
      : null;
  },
};

const sessionKey = (s: { appId: number; start: number } | null) =>
  s ? `${s.appId}:${s.start}` : "";

function closedSession(engine: NoticeEngine, ended: CurrentSession): Session | undefined {
  return engine
    .historyView()
    ?.view.sessions.find((s) => s.appId === ended.appId && s.start === ended.start);
}

function summaryOf(
  engine: Pick<NoticeEngine, "summary">,
  session: Session,
): Extract<Notice, { kind: "summary" }> {
  const week = engine.summary("week").games.find((g) => g.appId === session.appId);
  return {
    kind: "summary",
    appId: session.appId,
    name: session.name,
    activeMs: session.activeMs,
    weekMs: week?.activeMs ?? session.activeMs,
  };
}

/** The summary of the last finished session, as its notice says it; null before any. */
export function lastSummary(
  engine: Pick<NoticeEngine, "summary" | "historyView">,
): Extract<Notice, { kind: "summary" }> | null {
  const last = engine.historyView()?.view.sessions.at(-1);
  return last ? summaryOf(engine, last) : null;
}

/** What the notices remember between changes. */
interface Followed {
  readonly engine: NoticeEngine;
  readonly tell: (notice: Notice) => void;
  last: CurrentSession | null;
  failed: boolean;
  /** The running session's notices waiting to be due, and the ones it already got. */
  armed: Set<RunningKind>;
  given: Set<RunningKind>;
}

function runningKind(
  f: Followed,
  kind: RunningKind,
  current: CurrentSession,
  on: NoticeRules | null,
) {
  if (!on?.kinds.has(kind) || f.given.has(kind)) return void f.armed.delete(kind);
  const notice = DUE[kind](f.engine, current, on);
  if (!notice) return void f.armed.add(kind);
  if (f.armed.delete(kind)) f.tell(notice);
  f.given.add(kind);
}

function ended(f: Followed, current: CurrentSession | null, on: NoticeRules | null): void {
  const { last } = f;
  if (!last || sessionKey(last) === sessionKey(current)) return;
  const session = on?.kinds.has("summary") ? closedSession(f.engine, last) : undefined;
  if (session) f.tell(summaryOf(f.engine, session));
  f.armed = new Set();
  f.given = new Set();
}

function saveFailed(f: Followed, on: NoticeRules | null): void {
  const now = f.engine.state.get().saveFailed;
  if (now && !f.failed && on?.kinds.has("save-failed")) f.tell({ kind: "save-failed" });
  f.failed = now;
}

function check(f: Followed, on: NoticeRules | null): void {
  const current = f.engine.current();
  ended(f, current, on);
  f.last = current;
  if (current) {
    rearmOnPower(f, current);
    for (const kind of ["duration", "battery"] as const) runningKind(f, kind, current, on);
  }
  saveFailed(f, on);
}

/**
 * Gives the port each notice the rules turn on, once, as the engine's read model changes. A
 * session already past the length or the battery level when its notice turns on gets none.
 * `rules` is read at every change; null keeps every notice quiet.
 *
 * @returns The stop.
 * @example
 * const stop = followNotices(engine, port, () => noticeRules(settings.get()));
 * // on unload
 * stop();
 */
export function followNotices(
  engine: NoticeEngine,
  port: NoticePort,
  rules: () => NoticeRules | null,
  onError: (error: unknown) => void = () => undefined,
): () => void {
  const tell = (notice: Notice) => {
    try {
      port.notify(notice);
    } catch (error) {
      onError(error);
    }
  };
  const followed: Followed = {
    engine,
    tell,
    last: engine.current(),
    failed: engine.state.get().saveFailed,
    armed: new Set(),
    given: new Set(),
  };
  const changed = () => check(followed, rules());
  changed();
  return engine.state.subscribe(changed);
}
