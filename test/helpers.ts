// The test kit of `./testing`, plus what only these tests need.
import type { HistoryStore } from "../src/history/store";
import type { CaptureSignal, RawEvent } from "../src/sessions/events";

export * from "../src/testing/index";

/** Lets pending promise callbacks (storage writes, engine start) run, and the platform's
 *  compression streams, which finish on later turns of the event loop. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 500; i++) await Promise.resolve();
  await new Promise((done) => setTimeout(done, 20));
}

/** Writes the events through the store, starting a run where the stream does. */
export async function replay(store: HistoryStore, events: readonly RawEvent[]): Promise<void> {
  let run = 0;
  for (const { seq: _seq, run: at, at: wall, mono, ...signal } of events) {
    while (run < at) run = await store.startRun();
    await store.append(signal as CaptureSignal, wall, mono);
  }
}
