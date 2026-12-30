import { describe, expect, it } from "vitest";
import { type CaptureSink, createEngine } from "../../src/engine/engine";
import { patientReads, ReadsStopped, ReadTries, START_READS } from "../../src/history/patient";
import type { KeyValue } from "../../src/history/storage";
import { StorageTimeout } from "../../src/index";
import { memoryKeyValue } from "../../src/platform";
import { MINUTE, SECOND } from "../../src/shared/time";
import { flush, manualTime, T0 } from "../helpers";

type Time = ReturnType<typeof manualTime>;

/** Reads that fail the first `misses` times, by `miss`; every read counted. */
function flaky(kv: KeyValue, misses: number, miss: () => Promise<unknown>) {
  let reads = 0;
  const store: KeyValue = {
    get: (key) => (++reads <= misses ? miss() : kv.get(key)),
    set: (key, value) => kv.set(key, value),
    remove: (key) => kv.remove(key),
  };
  return { store, reads: () => reads };
}

const refused = () => Promise.reject(new Error("storage is not up"));
const silent = () => new Promise<unknown>(() => {});

const microtasks = async () => {
  for (let i = 0; i < 200; i++) await Promise.resolve();
};

/** Settles `task`, moving the clocks a second at a time while it is unsettled. */
async function settle<T>(task: Promise<T>, time: Time): Promise<T | Error> {
  let out: T | Error | undefined;
  const done = task.then(
    (value) => (out = value),
    (error: Error) => (out = error),
  );
  for (let at = 0; out === undefined && at < 5 * MINUTE; at += SECOND) {
    await microtasks();
    time.advance(SECOND);
  }
  await done;
  return out as T | Error;
}

/** A history with one session in it, as a store keeps it. */
async function storedSession() {
  const time = manualTime(T0);
  const kv = memoryKeyValue();
  const sinks: CaptureSink[] = [];
  const start = (sink: CaptureSink) => {
    sinks.push(sink);
    return { stop() {} };
  };
  const engine = createEngine({
    kv,
    storage: "persistent",
    clock: time.clock,
    scheduler: time.scheduler,
    source: { id: "manual", start },
  });
  await engine.start();
  sinks[0]?.({ kind: "app.start", appId: 7 });
  await flush();
  time.advance(30 * MINUTE);
  sinks[0]?.({ kind: "app.stop", appId: 7 });
  await flush();
  await engine.dispose();
  return kv;
}

describe("reads tried again", () => {
  it("answer once the storage does, after refusals and silences", async () => {
    const time = manualTime(T0);
    const kv = memoryKeyValue({ meta: 1 });
    for (const miss of [refused, silent]) {
      const reads = flaky(kv, 2, miss);
      const read = patientReads(reads.store, new ReadTries(time.scheduler)).get("meta");
      expect(await settle(read, time)).toBe(1);
      expect(reads.reads()).toBe(3);
    }
    expect(time.pending).toBe(0);
  });

  it("give up with the last failure once every attempt is spent", async () => {
    const time = manualTime(T0);
    const quiet = flaky(memoryKeyValue(), Infinity, silent);
    const failed = await settle(
      patientReads(quiet.store, new ReadTries(time.scheduler)).get("meta"),
      time,
    );
    expect(failed).toBeInstanceOf(StorageTimeout);
    expect(quiet.reads()).toBe(START_READS.attempts);
    const loud = flaky(memoryKeyValue(), Infinity, refused);
    const refusal = await settle(
      patientReads(loud.store, new ReadTries(time.scheduler)).get("meta"),
      time,
    );
    expect((refusal as Error).message).toBe("storage is not up");
    expect(time.pending).toBe(0);
  });

  it("start the engine over a storage still coming up, its history kept", async () => {
    for (const miss of [refused, silent]) {
      const kv = await storedSession();
      const before = kv.dump();
      expect(JSON.stringify(before.raw)).toContain('"appId":7');
      const time = manualTime(T0 + 60 * MINUTE);
      const reads = flaky(kv, 3, miss);
      const engine = createEngine({
        kv: reads.store,
        storage: "persistent",
        clock: time.clock,
        scheduler: time.scheduler,
        source: null,
      });
      expect(await settle(engine.start(), time)).toBeUndefined();
      expect(engine.state.get().ready).toBe(true);
      expect(engine.state.get().saveFailed).toBe(false);
      const after = kv.dump();
      expect(after.meta).toMatchObject({ device: (before.meta as { device: string }).device });
      expect((after.raw as unknown[]).slice(0, 4)).toEqual(before.raw);
      await engine.dispose();
    }
  });

  it("let the engine's start fail, writing nothing, when the storage never answers", async () => {
    const time = manualTime(T0);
    const kv = await storedSession();
    const before = kv.dump();
    const engine = createEngine({
      kv: flaky(kv, Infinity, silent).store,
      storage: "persistent",
      clock: time.clock,
      scheduler: time.scheduler,
      source: null,
    });
    expect(await settle(engine.start(), time)).toBeInstanceOf(StorageTimeout);
    expect(engine.state.get().ready).toBe(false);
    expect(kv.dump()).toEqual(before);
    await engine.dispose();
  });

  it("stop with the reads, failing the ones still tried and clearing their timers", async () => {
    const time = manualTime(T0);
    const tries = new ReadTries(time.scheduler);
    const quiet = flaky(memoryKeyValue(), Infinity, silent);
    const read = patientReads(quiet.store, tries).get("meta");
    const told = read.catch((error: Error) => error);
    time.advance(START_READS.limitMs);
    await microtasks();
    tries.stop();
    expect(await told).toBeInstanceOf(ReadsStopped);
    expect(time.pending).toBe(0);
    await expect(patientReads(quiet.store, tries).get("meta")).rejects.toBeInstanceOf(ReadsStopped);
  });

  it("leave no timer behind an engine disposed while its storage is silent", async () => {
    const time = manualTime(T0);
    const kv = await storedSession();
    const before = kv.dump();
    const quiet = flaky(kv, Infinity, silent);
    const engine = createEngine({
      kv: quiet.store,
      storage: "persistent",
      clock: time.clock,
      scheduler: time.scheduler,
      source: null,
    });
    const started = engine.start();
    time.advance(START_READS.limitMs + START_READS.retryMs);
    await microtasks();
    expect(time.pending).toBeGreaterThan(0);
    await engine.dispose();
    await expect(started).resolves.toBeUndefined();
    expect(time.pending).toBe(0);
    const reads = quiet.reads();
    time.advance(5 * MINUTE);
    await microtasks();
    expect(quiet.reads()).toBe(reads);
    expect(engine.state.get().ready).toBe(false);
    expect(kv.dump()).toEqual(before);
  });
});
