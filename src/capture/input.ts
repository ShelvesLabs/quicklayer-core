// The input reading of the core's backend as the engine's input port: the backend is asked at a
// fixed interval, and a change reaches the engine dated by when the backend says it set in.
import type { InputSource, Scheduler } from "../engine/engine";
import type { InputState } from "../sessions/events";

/**
 * The backend method that tells the player's input state.
 * @since 0.3.0
 */
export const INPUT_METHOD = "quicklayer_input_status";

/**
 * What the backend tells: the state and when it set in, in ms since the epoch.
 * @since 0.3.0
 */
export interface InputStatus {
  readonly state: InputState;
  readonly since: number;
}

const STATES: ReadonlySet<unknown> = new Set<InputState>(["active", "idle"]);

/**
 * The status in a reply's result; null for `unavailable` or anything else.
 * @since 0.3.0
 */
export function inputStatusOf(result: unknown): InputStatus | null {
  if (!result || typeof result !== "object") return null;
  const { state, since } = result as Record<string, unknown>;
  if (!STATES.has(state) || !Number.isSafeInteger(since)) return null;
  return { state: state as InputState, since: since as number };
}

/**
 * How often the backend is asked, in ms: 30 seconds.
 * @since 0.3.0
 */
export const INPUT_EVERY_MS = 30_000;

type Listener = (state: InputState, at?: number) => void;

/** One follower of the backend's reading: the last state told, its timer, and whether it ended. */
class Reading {
  private last: InputState | null = null;
  private timer: unknown = null;
  private stopped = false;

  constructor(
    private readonly ask: (method: string) => Promise<unknown>,
    private readonly scheduler: Scheduler,
    private readonly everyMs: number,
    private readonly listener: Listener,
  ) {}

  async tick(): Promise<void> {
    const status = inputStatusOf(await this.ask(INPUT_METHOD).catch(() => null));
    if (this.stopped) return;
    this.tell(status);
    this.timer = this.scheduler.setTimeout(() => void this.tick(), this.everyMs);
  }

  stop(): void {
    this.stopped = true;
    this.scheduler.clearTimeout(this.timer);
  }

  private tell(status: InputStatus | null): void {
    if (!status || status.state === this.last) return;
    this.last = status.state;
    this.listener(status.state, status.since);
  }
}

/**
 * The input port over a backend: `ask` calls a method and answers its result. While the backend
 * says unavailable, the port tells nothing and the time keeps being split by the idle state.
 * @since 0.3.0
 */
export function backendInput(
  ask: (method: string) => Promise<unknown>,
  scheduler: Scheduler,
  everyMs = INPUT_EVERY_MS,
): InputSource {
  return {
    follow(listener) {
      const reading = new Reading(ask, scheduler, everyMs, listener);
      void reading.tick();
      return () => reading.stop();
    },
  };
}
