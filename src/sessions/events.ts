// Sources emit `CaptureSignal`s; the engine stamps them into `RawEvent`s and keeps them for a
// short time, so sessions can be rebuilt after a crash or restart.

/** Whether the game window has focus. `unknown` when the source cannot tell. */
export type FocusState = "focused" | "background" | "unknown";
export type IdleState = "active" | "idle" | "unknown";

/** The largest app id: the client's ids are unsigned 32-bit integers, shortcuts included. */
export const MAX_APP_ID = 0xffff_ffff;

export function isAppId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_APP_ID;
}

export type CaptureSignal =
  /** `snapshot`: the app was already running when capture started (true start unknown). */
  | {
      readonly kind: "app.start";
      readonly appId: number;
      readonly name?: string;
      readonly snapshot?: boolean;
    }
  /** `uncertain`: the source could not tell for sure when the app stopped. */
  | { readonly kind: "app.stop"; readonly appId: number; readonly uncertain?: boolean }
  | { readonly kind: "focus"; readonly state: FocusState }
  | { readonly kind: "idle"; readonly state: IdleState }
  /** `uncertain`: the source could not tell for sure that the device slept or woke. */
  | { readonly kind: "suspend"; readonly uncertain?: boolean }
  | { readonly kind: "resume"; readonly uncertain?: boolean }
  /** The source knows the wall clock jumped by `deltaMs` (for example a time zone or NTP change). */
  | { readonly kind: "clock.jump"; readonly deltaMs: number }
  /** Liveness mark written while a game runs, so a crash loses at most one interval. */
  | { readonly kind: "checkpoint" }
  /** Clean end of a capture run (edition unloaded); open sessions may continue in the next run. */
  | { readonly kind: "run.stop" }
  /** Battery level in percent and whether the device is on external power, charging or not. */
  | { readonly kind: "battery"; readonly level: number; readonly charging: boolean }
  /** The signed-in account as the platform's opaque id, or null while none is known. */
  | { readonly kind: "account"; readonly id: string | null };

export type SignalKind = CaptureSignal["kind"];

export interface EventStamp {
  readonly seq: number;
  readonly run: number;
  readonly at: number;
  readonly mono: number;
}

export type RawEvent = EventStamp & CaptureSignal;

const KINDS: ReadonlySet<string> = new Set<SignalKind>([
  "app.start",
  "app.stop",
  "focus",
  "idle",
  "suspend",
  "resume",
  "clock.jump",
  "checkpoint",
  "run.stop",
  "battery",
  "account",
]);
const FOCUS: ReadonlySet<string> = new Set<FocusState>(["focused", "background", "unknown"]);
const IDLE: ReadonlySet<string> = new Set<IdleState>(["active", "idle", "unknown"]);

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

/** The payload check of each kind that carries one. */
const PAYLOADS: Readonly<Partial<Record<SignalKind, (o: Payload) => boolean>>> = {
  "app.start": validApp,
  "app.stop": validStop,
  focus: (o) => FOCUS.has(o.state as string),
  idle: (o) => IDLE.has(o.state as string),
  "clock.jump": (o) => isNum(o.deltaMs),
  suspend: validSleep,
  resume: validSleep,
  battery: validBattery,
  account: (o) => o.id === null || isHexId(o.id),
};

function validPayload(o: Payload): boolean {
  return PAYLOADS[o.kind as SignalKind]?.(o) ?? true;
}

export function isCaptureSignal(value: unknown): value is CaptureSignal {
  if (!value || typeof value !== "object") return false;
  const o = value as Record<string, unknown>;
  return KINDS.has(o.kind as string) && validPayload(o);
}

export function isRawEvent(value: unknown): value is RawEvent {
  if (!isCaptureSignal(value)) return false;
  const o = value as unknown as Record<string, unknown>;
  return isNum(o.seq) && isNum(o.run) && isNum(o.at) && isNum(o.mono);
}
