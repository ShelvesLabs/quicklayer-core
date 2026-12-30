// An edition's storage can refuse reads, or leave them unanswered, while its host is still
// coming up. A read that fails is tried again a few times and never taken as "nothing stored":
// a slow start must not look like an empty history, which the store would then write over.
import type { DataPlaces, KeyValue } from "./storage";

/** The timers the reads are bounded by: the engine's scheduler fits. */
export interface ReadTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** How long one read may take, how many are made, and how far apart. */
export interface ReadLimits {
  readonly attempts: number;
  readonly limitMs: number;
  readonly retryMs: number;
}

/** Up to about 70 s in all: longer than a host takes to answer once it is up. */
export const START_READS: ReadLimits = { attempts: 6, limitMs: 10_000, retryMs: 2_000 };

/** The read did not answer in time. */
export class StorageTimeout extends Error {
  constructor(key: string, ms: number) {
    super(`storage read of "${key}" did not answer in ${ms} ms`);
    this.name = "StorageTimeout";
  }
}

/** The reads were stopped before this one answered. */
export class ReadsStopped extends Error {
  constructor() {
    super("storage reads stopped");
    this.name = "ReadsStopped";
  }
}

/** The timers of reads still being tried: `stop` clears them all and fails those reads. */
export class ReadTries {
  private readonly cuts = new Set<() => void>();
  private stopped = false;

  constructor(
    private readonly timers: ReadTimers,
    readonly limits: ReadLimits = START_READS,
  ) {}

  /** Calls `fn` after `ms`, or `cut` at once if `stop` comes first; the answer clears it. */
  after(ms: number, fn: () => void, cut: (error: Error) => void): () => void {
    if (this.stopped) {
      cut(new ReadsStopped());
      return () => undefined;
    }
    const clear = () => {
      this.cuts.delete(stop);
      this.timers.clearTimeout(handle);
    };
    const stop = () => {
      clear();
      cut(new ReadsStopped());
    };
    const handle = this.timers.setTimeout(() => {
      clear();
      fn();
    }, ms);
    this.cuts.add(stop);
    return clear;
  }

  /** Fails every read still being tried, and every one asked after. */
  stop(): void {
    this.stopped = true;
    for (const stop of [...this.cuts]) stop();
  }
}

function within<T>(read: () => Promise<T>, fail: () => Error, tries: ReadTries) {
  return new Promise<T>((resolve, reject) => {
    const clear = tries.after(tries.limits.limitMs, () => reject(fail()), reject);
    read().then(resolve, reject).finally(clear);
  });
}

const later = (tries: ReadTries) =>
  new Promise<void>((resolve, reject) => void tries.after(tries.limits.retryMs, resolve, reject));

async function retried(key: string, kv: KeyValue, left: number, tries: ReadTries) {
  const fail = () => new StorageTimeout(key, tries.limits.limitMs);
  try {
    return await within(() => kv.get(key), fail, tries);
  } catch (error) {
    if (left <= 1 || error instanceof ReadsStopped) throw error;
  }
  await later(tries);
  return retried(key, kv, left - 1, tries);
}

/** `kv` with each read bounded and tried again until the limits are spent; the last failure is
 *  thrown. Writes and removals go through as they are. */
export function patientReads(kv: KeyValue, tries: ReadTries): KeyValue {
  return {
    get: (key) => retried(key, kv, tries.limits.attempts, tries),
    set: (key, value) => kv.set(key, value),
    remove: (key) => kv.remove(key),
  };
}

/** `places` with the restore points read as `patientReads` does, where the edition keeps them. */
export function patientPlaces(places: DataPlaces, tries: ReadTries): DataPlaces {
  const points = places.restorePoints;
  return points ? { ...places, restorePoints: patientReads(points, tries) } : places;
}
