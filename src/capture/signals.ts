// What a place tells of its apps, its sleeps and its user, as the signals the engine records. What
// the place is not sure of reaches the engine as uncertain.
import { type CaptureSignal, type IdleState, isAppId } from "../sessions/events";

/**
 * One thing a place tells: an app's start or stop, a sleep, a wake, or the user's activity.
 * @since 0.3.0
 */
export interface AppNotice {
  /** What happened. An {@link IdleState} is the user's activity, `unknown` when the place cannot tell. */
  readonly kind: "app.start" | "app.stop" | "suspend" | "resume" | IdleState;
  /** The app, on its start and stop. */
  readonly appId?: number;
  /** The app's name on its start, when the place knows it. */
  readonly name?: string;
  /** False when the place inferred it rather than heard it. */
  readonly exact: boolean;
}

/**
 * An app that was already running when capture started.
 * @since 0.3.0
 */
export interface AlreadyRunning {
  /** The app. */
  readonly appId: number;
  /** Its name, when the place knows it. */
  readonly name?: string;
  /** When it started, in ms since the epoch, when the place knows it. */
  readonly since?: number;
}

/**
 * A signal and when it happened: what a `CaptureSink` takes.
 * @since 0.3.0
 */
export interface DatedSignal {
  /** The signal. */
  readonly signal: CaptureSignal;
  /** Wall time, in ms since the epoch; absent when unknown. */
  readonly at?: number;
}

function started(appId: number, name: string | undefined, sure: boolean): CaptureSignal {
  return { kind: "app.start", appId, ...(name && { name }), ...(!sure && { snapshot: true }) };
}

function appSignal({ kind, appId, name, exact }: AppNotice): CaptureSignal | null {
  if (!isAppId(appId)) return null;
  if (kind === "app.start") return started(appId, name, exact);
  return { kind: "app.stop", appId, ...(!exact && { uncertain: true }) };
}

/**
 * The signal for what a place tells, or null for an app without a valid id and for a kind that is
 * none of these.
 * @example
 * place.subscribe((notice) => {
 *   const signal = noticeSignal(notice);
 *   if (signal) sink(signal, notice.at);
 * });
 * @since 0.3.0
 */
export function noticeSignal(notice: AppNotice): CaptureSignal | null {
  switch (notice.kind) {
    case "app.start":
    case "app.stop":
      return appSignal(notice);
    case "suspend":
    case "resume":
      return { kind: notice.kind, ...(!notice.exact && { uncertain: true }) };
    case "active":
    case "idle":
    case "unknown":
      return { kind: "idle", state: notice.kind };
    default:
      return null;
  }
}

/**
 * The start of an app that was already running: dated when its start is known, a snapshot when it
 * is not, or null without a valid id.
 * @example
 * for (const app of place.running()) {
 *   const start = runningSignal(app);
 *   if (start) sink(start.signal, start.at);
 * }
 * @since 0.3.0
 */
export function runningSignal({ appId, name, since }: AlreadyRunning): DatedSignal | null {
  if (!isAppId(appId)) return null;
  if (since === undefined) return { signal: started(appId, name, false) };
  return { signal: started(appId, name, true), at: since };
}
