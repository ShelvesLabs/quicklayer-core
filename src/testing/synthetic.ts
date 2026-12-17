import type { CaptureSource, Clock, Scheduler } from "../engine/engine";
import type { CaptureSignal } from "../sessions/events";
import type { HistoryStore } from "../history/store";

/** Synthetic capture: scripted scenarios for tests and previews. Never used on a real device. */

export interface ScriptedEvent {
  /** When it happens, from the start of the live run; zero or less means it already did. */
  readonly offsetMs: number;
  /** The signal. */
  readonly signal: CaptureSignal;
  /** Monotonic offset when it must differ from `offsetMs` (clock jump scenarios). */
  readonly monoOffsetMs?: number;
}

/** A scripted history and live run. */
export interface Scenario {
  /** Names the scenario; the source's `id` is `synthetic:<id>`. */
  readonly id: string;
  /** What it shows. */
  readonly description: string;
  /** Earlier capture runs (one array per edition start, in time order), written straight into the history. */
  readonly history: readonly (readonly ScriptedEvent[])[];
  /** Signals of the live run: past ones are replayed at start, future ones on a timer. */
  readonly live: readonly ScriptedEvent[];
}

/** The clock dates the replayed signals; the scheduler delivers the future ones. */
export interface SyntheticOptions {
  /** Dates the replayed signals. */
  readonly clock: Pick<Clock, "now">;
  /** Delivers the future ones. */
  readonly scheduler: Scheduler;
}

/**
 * A capture source that plays a scenario: past signals at start, future ones on the scheduler.
 * @example
 * const time = manualTime();
 * const source = createSyntheticSource(SCENARIOS["week-of-play"], {
 *   clock: time.clock,
 *   scheduler: time.scheduler,
 * });
 */
export function createSyntheticSource(
  scenario: Scenario,
  options: SyntheticOptions,
): CaptureSource {
  const { clock, scheduler } = options;
  return {
    id: `synthetic:${scenario.id}`,
    start(sink) {
      const startedAt = clock.now();
      const steps = [...scenario.live].sort((a, b) => a.offsetMs - b.offsetMs);
      // The past ones first, dated; then a timer for each one still ahead.
      for (const step of steps.filter((s) => s.offsetMs <= 0))
        sink(step.signal, startedAt + step.offsetMs);
      const timers = steps
        .filter((s) => s.offsetMs > 0)
        .map((step) => scheduler.setTimeout(() => sink(step.signal), step.offsetMs));
      return {
        stop() {
          for (const t of timers.splice(0)) scheduler.clearTimeout(t);
        },
      };
    },
  };
}

/** Writes a scenario's earlier runs into a history store, as if they had been captured. Previews and tests only. */

export async function seedHistory(
  store: HistoryStore,
  scenario: Scenario,
  now: number,
): Promise<void> {
  for (const run of scenario.history) {
    await store.startRun();
    for (const step of [...run].sort((a, b) => a.offsetMs - b.offsetMs)) {
      await store.append(
        step.signal,
        now + step.offsetMs,
        now + (step.monoOffsetMs ?? step.offsetMs),
      );
    }
  }
}
