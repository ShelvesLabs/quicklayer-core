// Sources emit `CaptureSignal`s; the engine stamps them into `RawEvent`s and keeps them for a
// short time, so sessions can be rebuilt after a crash or restart.
import { isPowerSample, type PowerSample } from "../power/power";

/** Whether the game window has focus. `unknown` when the source cannot tell. */
export type FocusState = "focused" | "background" | "unknown";
/** Whether the player touches the controls; `unknown` when the source cannot tell. */
export type IdleState = "active" | "idle" | "unknown";
/**
 * Whether the player touches any of the device's controls, as a reading of its input devices tells.
 * @since 0.3.0
 */
export type InputState = "active" | "idle";

/** The largest app id: the client's ids are unsigned 32-bit integers, shortcuts included. */
export const MAX_APP_ID = 0xffff_ffff;

/** True for an app id: an integer from 1 to 2^32 - 1. */
export function isAppId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_APP_ID;
}

/** What a source reports. The engine stamps each one into a `RawEvent`. */
export type CaptureSignal =
  /** `snapshot`: the app was already running when capture started (true start unknown). */
  | {
      readonly kind: "app.start";
      readonly appId: number;
      readonly name?: string;
      readonly snapshot?: boolean;
      /** The number of the play it goes on with, for one written again later than it was told. */
      readonly play?: number;
    }
  /** `uncertain`: the source could not tell for sure when the app stopped. */
  | { readonly kind: "app.stop"; readonly appId: number; readonly uncertain?: boolean }
  | { readonly kind: "focus"; readonly state: FocusState }
  | { readonly kind: "idle"; readonly state: IdleState }
  /**
   * What a reading of the input devices tells; from the first one after capture starts, it splits
   * the time with and without input in place of the idle state.
   * @since 0.3.0
   */
  | { readonly kind: "input"; readonly state: InputState }
  /** `uncertain`: the source could not tell for sure that the device slept or woke. */
  | { readonly kind: "suspend"; readonly uncertain?: boolean }
  | { readonly kind: "resume"; readonly uncertain?: boolean }
  /** The source knows the wall clock jumped by `deltaMs` (for example a time zone or NTP change). */
  | { readonly kind: "clock.jump"; readonly deltaMs: number }
  /** Liveness mark written while a game runs, so a crash loses at most one interval. */
  | { readonly kind: "checkpoint" }
  /** Clean end of a capture run (edition unloaded); open sessions may continue in the next run.
   *  `paused`: the user paused the recording, and no time until it resumes is play. */
  | { readonly kind: "run.stop"; readonly paused?: true }
  /** Battery level in percent and whether the device is on external power, charging or not. */
  | { readonly kind: "battery"; readonly level: number; readonly charging: boolean }
  /** The signed-in account as the platform's opaque id, or null while none is known. */
  | { readonly kind: "account"; readonly id: string | null }
  /**
   * What feeds the device and what was read of it; `changed` when the source told, at that
   * moment, that the supply was another.
   * @since 0.3.0
   */
  | ({ readonly kind: "power"; readonly changed?: true } & PowerSample);

/** Every kind of signal. */
export type SignalKind = CaptureSignal["kind"];

/** What the engine adds to a signal. */
export interface EventStamp {
  /** The event's number, growing by one. */
  readonly seq: number;
  /** The capture run it belongs to; grows at each start of the edition. */
  readonly run: number;
  /** Wall time, in ms since the epoch. */
  readonly at: number;
  /** Monotonic time in its run, in ms. */
  readonly mono: number;
}

/** A signal with its stamp: what the history stores. */
export type RawEvent = EventStamp & CaptureSignal;

const KINDS: ReadonlySet<string> = new Set<SignalKind>([
  "app.start",
  "app.stop",
  "focus",
  "idle",
  "input",
  "suspend",
  "resume",
  "clock.jump",
  "checkpoint",
  "run.stop",
  "battery",
  "account",
  "power",
]);
const FOCUS: ReadonlySet<string> = new Set<FocusState>(["focused", "background", "unknown"]);
const IDLE: ReadonlySet<string> = new Set<IdleState>(["active", "idle", "unknown"]);
const INPUT: ReadonlySet<string> = new Set<InputState>(["active", "idle"]);

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** 32 lowercase hex characters: the platform's opaque account ids and the history's device id. */
export const isHexId = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{32}$/.test(v);

type Payload = Record<string, unknown>;

const validApp = (o: Payload) =>
  isAppId(o.appId) && (o.name === undefined || typeof o.name === "string");
const validSleep = (o: Payload) => o.uncertain === undefined || typeof o.uncertain === "boolean";
const validStop = (o: Payload) => validApp(o) && validSleep(o);
const validBattery = (o: Payload) =>
  isNum(o.level) && o.level >= 0 && o.level <= 100 && typeof o.charging === "boolean";
const validEnd = (o: Payload) => o.paused === undefined || o.paused === true;
const validPower = (o: Payload) =>
  isPowerSample(o) && (o.changed === undefined || o.changed === true);

/** The payload check of each kind that carries one. */
const PAYLOADS: Readonly<Partial<Record<SignalKind, (o: Payload) => boolean>>> = {
  "app.start": (o) => validApp(o) && (o.play === undefined || isNum(o.play)),
  "app.stop": validStop,
  focus: (o) => FOCUS.has(o.state as string),
  idle: (o) => IDLE.has(o.state as string),
  input: (o) => INPUT.has(o.state as string),
  "clock.jump": (o) => isNum(o.deltaMs),
  "run.stop": validEnd,
  suspend: validSleep,
  resume: validSleep,
  battery: validBattery,
  account: (o) => o.id === null || isHexId(o.id),
  power: validPower,
};

function validPayload(o: Payload): boolean {
  return PAYLOADS[o.kind as SignalKind]?.(o) ?? true;
}

/** True when `value` is a well-formed signal. */
export function isCaptureSignal(value: unknown): value is CaptureSignal {
  if (!value || typeof value !== "object") return false;
  const o = value as Record<string, unknown>;
  return KINDS.has(o.kind as string) && validPayload(o);
}

/** True when `value` is a signal with its stamp. */
export function isRawEvent(value: unknown): value is RawEvent {
  if (!isCaptureSignal(value)) return false;
  const o = value as unknown as Record<string, unknown>;
  return isNum(o.seq) && isNum(o.run) && isNum(o.at) && isNum(o.mono);
}
