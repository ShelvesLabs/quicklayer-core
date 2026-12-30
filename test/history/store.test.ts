import { describe, expect, it } from "vitest";
import { HistoryStore } from "../../src/history/store";
import { KEYS, SCHEMA_VERSION } from "../../src/history/records";
import type { KeyValue } from "../../src/history/storage";
import { memoryKeyValue } from "../../src/platform";
import type { PowerSupply } from "../../src/power/power";
import type { CaptureSignal } from "../../src/sessions/events";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { T0 } from "../helpers";

async function playOnce(
  store: HistoryStore,
  start: number,
  minutes: number,
  appId = 1,
): Promise<void> {
  await store.append({ kind: "app.start", appId }, start, start);
  await store.append({ kind: "idle", state: "active" }, start + 1, start + 1);
  await store.append(
    { kind: "app.stop", appId },
    start + minutes * MINUTE,
    start + minutes * MINUTE,
  );
}

describe("history store", () => {
  it("initializes an empty storage and persists every key", async () => {
    const kv = memoryKeyValue();
    const store = await HistoryStore.open(kv);
    expect(store.status).toBe("ok");
    expect(Object.keys(kv.dump()).sort()).toEqual(Object.values(KEYS).sort());
    expect(kv.dump().meta).toMatchObject({ schema: SCHEMA_VERSION, run: 0 });
  });

  it("stamps events with increasing sequence numbers and the live run", async () => {
    const store = await HistoryStore.open(memoryKeyValue());
    expect(await store.append({ kind: "checkpoint" }, T0, 0)).toBeNull();
    const run = await store.startRun();
    const a = await store.append({ kind: "app.start", appId: 1 }, T0, 0);
    const b = await store.append({ kind: "app.stop", appId: 1 }, T0 + 1, 1);
    expect([a?.seq, b?.seq, a?.run]).toEqual([1, 2, run]);
  });

  it("closeRun leaves the run stop as the last stored copy and refuses later signals", async () => {
    const kv = memoryKeyValue();
    let gate: Promise<void> | null = null;
    let open = () => {};
    const store = await HistoryStore.open({
      ...kv,
      set: async (key, value) => {
        if (gate) await gate;
        return kv.set(key, value);
      },
    });
    await store.startRun();
    gate = new Promise((resolve) => {
      open = resolve;
    });
    const queued = store.append({ kind: "app.start", appId: 1 }, T0, 0);
    const closed = store.closeRun(T0 + MINUTE, MINUTE);
    gate = null;
    open();
    await Promise.all([queued, closed]);
    expect(await store.append({ kind: "idle", state: "active" }, T0 + 2 * MINUTE, 2 * MINUTE)).toBe(
      null,
    );
    await store.flush();
    const stored = kv.dump() as { raw: { kind: string }[]; meta: { nextSeq: number } };
    expect(stored.raw.map((e) => e.kind)).toEqual(["app.start", "run.stop"]);
    expect(stored.meta.nextSeq).toBe(3);
  });

  it("rebuilds sessions from the persisted raw events after a restart", async () => {
    const kv = memoryKeyValue();
    const first = await HistoryStore.open(kv);
    await first.startRun();
    await first.append({ kind: "app.start", appId: 1 }, T0, 0);
    await first.append({ kind: "checkpoint" }, T0 + 30 * MINUTE, 30 * MINUTE);
    await first.flush();

    const second = await HistoryStore.open(kv);
    expect(second.rawCount).toBe(2);
    const run = await second.startRun();
    expect(run).toBe(2);
    await second.append({ kind: "app.start", appId: 1, snapshot: true }, T0 + 35 * MINUTE, 0);
    const view = second.view(T0 + 50 * MINUTE);
    expect(view.open).toHaveLength(1);
    expect(view.open[0].activeMs).toBe(50 * MINUTE);
  });

  it("compacts old sessions and drops their raw events; the view holds", async () => {
    const store = await HistoryStore.open(memoryKeyValue());
    await store.startRun();
    await playOnce(store, T0 - 2 * DAY, 60);
    await playOnce(store, T0 - 1 * HOUR, 30, 2);
    const now = T0;
    const before = store.view(now);
    const report = await store.compact(now);
    expect(report.finalized).toBe(1);
    expect(store.rawCount).toBe(4); // the 3 events of game 2 plus the idle state carried over
    expect(store.view(now).sessions).toEqual(before.sessions);
    expect((await store.compact(now)).finalized).toBe(0);
    expect(store.view(now).sessions).toEqual(before.sessions);
  });

  it("keeps the raw events of a game still open, however old", async () => {
    const store = await HistoryStore.open(memoryKeyValue());
    await store.startRun();
    await store.append({ kind: "app.start", appId: 1 }, T0 - 3 * DAY, 0);
    await store.append({ kind: "checkpoint" }, T0 - HOUR, 3 * DAY - HOUR);
    await store.compact(T0);
    expect(store.rawCount).toBe(2);
    expect(store.view(T0).open).toMatchObject([{ appId: 1, start: T0 - 3 * DAY }]);
  });

  it("keeps only daily totals of sessions past the retention", async () => {
    const store = await HistoryStore.open(memoryKeyValue(), { policy: { retentionDays: 7 } });
    await store.startRun();
    await playOnce(store, T0 - 10 * DAY, 60, 91);
    await playOnce(store, T0 - 2 * DAY, 60, 92);
    const report = await store.compact(T0);
    expect(report.folded).toBe(1);
    expect(store.view(T0).sessions.map((s) => s.appId)).toEqual([92]);
    expect(store.view(T0).daily).toMatchObject([{ appId: 91, sessions: 1, activeMs: HOUR }]);
    store.setPolicy({ retentionDays: 1 });
    expect(store.view(T0).sessions).toEqual([]);
  });

  it("bounds the raw log and the session list", async () => {
    const store = await HistoryStore.open(memoryKeyValue(), {
      policy: { maxRawEvents: 10, maxSessions: 3 },
    });
    await store.startRun();
    for (let i = 0; i < 6; i++) await playOnce(store, T0 - (10 - i) * DAY, 20, 100 + i);
    expect(store.rawCount).toBe(10);
    expect(store.overflow).toBe(8);
    for (let i = 0; i < 6; i++) await playOnce(store, T0 - (8 - i) * HOUR * 24, 20, 200 + i);
    await store.compact(T0);
    expect(store.view(T0).sessions.length).toBeLessThanOrEqual(3 + 1);
  });

  it("keeps a game open however long its checkpoints fill the raw log", async () => {
    const store = await HistoryStore.open(memoryKeyValue(), { policy: { maxRawEvents: 20 } });
    await store.startRun();
    await store.append({ kind: "app.start", appId: 1 }, T0, 0);
    await store.append({ kind: "idle", state: "active" }, T0, 0);
    for (let n = 1; n <= 100; n++) {
      const at = T0 + n * 5 * MINUTE;
      await store.append({ kind: "checkpoint" }, at, at - T0);
      await store.append(
        { kind: "battery", level: 100 - Math.floor(n / 2), charging: false },
        at,
        at - T0,
      );
    }
    const now = T0 + 500 * MINUTE;
    expect(store.rawCount).toBeLessThanOrEqual(20);
    expect(store.overflow).toBe(0);
    expect(store.view(now).open).toMatchObject([
      { id: "1@1", start: T0, activeMs: 500 * MINUTE, battery: { from: 100, to: 50 } },
    ]);
  });

  it("drops invalid persisted entries instead of failing", async () => {
    const kv = memoryKeyValue({
      meta: { schema: SCHEMA_VERSION, nextSeq: 5, run: 1, overflow: 0 },
      raw: [
        { kind: "app.start", appId: 1, seq: 1, run: 1, at: T0, mono: 0 },
        { kind: "nope" },
        null,
        { kind: "app.stop", appId: 1, seq: "x" },
      ],
      sessions: [{ id: "bad" }],
    });
    const store = await HistoryStore.open(kv);
    expect(store.status).toBe("ok");
    expect(store.rawCount).toBe(1);
    expect(store.view(T0).sessions).toEqual([]);
  });

  it("purges every event and session but keeps the pause choice", async () => {
    const kv = memoryKeyValue();
    const store = await HistoryStore.open(kv);
    await store.startRun();
    await playOnce(store, T0 - DAY, 60);
    await store.compact(T0);
    await store.setPaused(true);
    await store.purge();
    expect(store.rawCount).toBe(0);
    expect(store.view(T0).sessions).toEqual([]);
    expect(kv.dump().raw).toBeUndefined();
    expect(kv.dump().sessions).toBeUndefined();
    expect(kv.dump().prefs).toEqual({ paused: true });
    const reopened = await HistoryStore.open(kv);
    expect(reopened.paused).toBe(true);
    expect(reopened.status).toBe("ok");
  });

  it("records nothing while paused", async () => {
    const store = await HistoryStore.open(memoryKeyValue());
    await store.startRun();
    await store.setPaused(true);
    expect(await store.append({ kind: "app.start", appId: 1 }, T0, 0)).toBeNull();
    expect(store.rawCount).toBe(0);
  });

  it("goes read-only on data from a newer version, never overwriting it", async () => {
    const meta = { schema: SCHEMA_VERSION + 1, nextSeq: 3, run: 4, overflow: 0 };
    const kv = memoryKeyValue({ meta, raw: [], sessions: [], future: "x" });
    const store = await HistoryStore.open(kv);
    expect(store.status).toBe("read-only");
    await store.startRun();
    expect(await store.append({ kind: "checkpoint" }, T0, 0)).toBeNull();
    await store.compact(T0);
    expect(kv.dump().meta).toEqual(meta);
  });

  it("runs registered migrations in order", async () => {
    const kv = memoryKeyValue({
      meta: { schema: 0, nextSeq: 1, run: 2 },
      sessions: [],
      legacyRaw: [],
    });
    const store = await HistoryStore.open(kv, {
      migrations: {
        0: (d) => ({
          ...d,
          raw: d.legacyRaw,
          meta: { ...(d.meta as object), schema: 1, overflow: 0 },
        }),
      },
    });
    expect(store.status).toBe("ok");
    expect(kv.dump().meta).toMatchObject({ schema: SCHEMA_VERSION, run: 2 });
  });

  it("resets when no migration path exists, and reports it", async () => {
    const kv = memoryKeyValue({ meta: { schema: 0, nextSeq: 9, run: 2 }, raw: [], sessions: [] });
    const store = await HistoryStore.open(kv);
    expect(store.status).toBe("reset");
    expect(kv.dump().meta).toMatchObject({ schema: SCHEMA_VERSION });
  });

  it("resets unreadable data without meta", async () => {
    const store = await HistoryStore.open(memoryKeyValue({ raw: "garbage" }));
    expect(store.status).toBe("reset");
  });

  it("writes in order, lets a failed write pass, resolves the flush", async () => {
    const inner = memoryKeyValue();
    let failNext = false;
    const flaky: KeyValue = {
      get: (key) => inner.get(key),
      set: async (key, value) => {
        if (failNext) {
          failNext = false;
          throw new Error("storage busy");
        }
        await inner.set(key, value);
      },
      remove: (key) => inner.remove(key),
    };
    const store = await HistoryStore.open(flaky);
    await store.startRun();
    failNext = true;
    const first = store.append({ kind: "checkpoint" }, T0, 0);
    const second = store.append({ kind: "checkpoint" }, T0 + 1, 1);
    await expect(first).rejects.toMatchObject({ code: "unavailable" });
    await expect(second).resolves.toMatchObject({ seq: 2 });
    await store.flush();
    expect((inner.dump().raw as unknown[]).length).toBe(2);
  });

  it("reads app ids stored as decimal text as numbers and writes them back", async () => {
    const stored = () => ({
      raw: [
        {
          kind: "app.start",
          appId: "910001",
          name: "Starfall Tactics",
          seq: 1,
          run: 1,
          at: T0 - HOUR,
          mono: 0,
        },
        { kind: "app.stop", appId: "910001", seq: 2, run: 1, at: T0, mono: HOUR },
        { kind: "app.start", appId: "shortcut:x", seq: 3, run: 1, at: T0, mono: HOUR },
      ],
      sessions: [
        {
          id: "4241608999@7",
          appId: "4241608999",
          start: T0 - DAY,
          end: T0 - DAY + HOUR,
          activeMs: HOUR,
          flags: {},
        },
        { id: "0@8", appId: "0", start: T0 - DAY, end: T0 - DAY + HOUR, activeMs: HOUR, flags: {} },
      ],
      daily: [
        {
          day: 1,
          appId: "910003",
          start: T0 - 2 * DAY,
          end: T0 - 2 * DAY + HOUR,
          sessions: 1,
          activeMs: HOUR,
        },
      ],
    });
    const kv = memoryKeyValue({
      meta: { schema: SCHEMA_VERSION, nextSeq: 4, run: 1, overflow: 0 },
      ...stored(),
    });
    const store = await HistoryStore.open(kv);
    expect(store.status).toBe("ok");
    const view = store.view(T0);
    expect(view.sessions.map((s) => [s.id, s.appId])).toEqual([
      ["4241608999@7", 4241608999],
      ["910001@1", 910001],
    ]);
    expect(view.daily.map((d) => [d.day, d.appId])).toEqual([[1, 910003]]);
    const dump = kv.dump() as Record<string, { appId: unknown }[]>;
    expect(dump.raw?.map((e) => e.appId)).toEqual([910001, 910001]);
    expect(dump.sessions?.map((s) => s.appId)).toEqual([4241608999]);
    expect(dump.daily?.map((d) => d.appId)).toEqual([910003]);

    // Data of a newer version is read the same way and never written.
    const newer = {
      meta: { schema: SCHEMA_VERSION + 1, nextSeq: 4, run: 1, overflow: 0 },
      ...stored(),
    };
    const readOnly = memoryKeyValue(structuredClone(newer));
    const kept = await HistoryStore.open(readOnly);
    expect(kept.status).toBe("read-only");
    expect(kept.view(T0).sessions.map((s) => s.appId)).toEqual([4241608999, 910001]);
    expect(readOnly.dump()).toEqual(newer);
  });

  it("keeps the pause on every reset", async () => {
    const paused = { paused: true };
    for (const stored of [
      { meta: { schema: 0, nextSeq: 9, run: 2 }, raw: [], sessions: [], prefs: paused },
      { raw: "garbage", prefs: paused },
    ]) {
      const kv = memoryKeyValue(stored);
      const store = await HistoryStore.open(kv);
      expect(store.status).toBe("reset");
      expect(store.paused).toBe(true);
      await store.startRun();
      expect(await store.append({ kind: "app.start", appId: 1 }, T0, T0)).toBeNull();
      await store.flush();
      expect(kv.dump().prefs).toEqual(paused);
      expect(kv.dump().raw).toEqual([]);
    }
  });
});

describe("a full log with power readings", () => {
  type Told = readonly [minute: number, signal: CaptureSignal];
  const reading = (level: number, supply: PowerSupply = "battery", more = {}): CaptureSignal => ({
    kind: "power",
    supply,
    level,
    power: { value: 9, scope: "system" },
    ...more,
  });
  const CHECKPOINT: CaptureSignal = { kind: "checkpoint" };
  /** What one mark writes: the checkpoint, the battery's sample and the reading. */
  function mark(minute: number): Told[] {
    const level = 95 - Math.floor(minute / 20);
    const signals = [CHECKPOINT, { kind: "battery", level, charging: false }, reading(level)];
    return signals.map((signal): Told => [minute, signal as CaptureSignal]);
  }

  /** The sessions of a game before and of one with `told` in it. */
  async function kept(told: readonly Told[], end: number) {
    const store = await HistoryStore.open(memoryKeyValue());
    await store.startRun();
    const all: Told[] = [
      [-60, { kind: "app.start", appId: 2 }],
      [-30, { kind: "app.stop", appId: 2 }],
      [0, { kind: "app.start", appId: 1 }],
      ...told,
      [end, { kind: "app.stop", appId: 1 }],
    ];
    for (const [minute, signal] of all)
      await store.append(signal, T0 + minute * MINUTE, minute * MINUTE, true);
    const { sessions } = store.view(T0 + end * MINUTE);
    const times = sessions.map((s) => [s.appId, s.start, s.end, s.activeMs, s.battery, s.flags]);
    return { sessions, times, overflow: store.overflow };
  }

  const withBatteryAlone = (told: readonly Told[], end: number) =>
    kept(
      told.filter(([, signal]) => signal.kind !== "power"),
      end,
    );

  it("keeps the sessions a battery alone would, a mark a minute for thirteen hours", async () => {
    const told = Array.from({ length: 780 }, (_, minute) => mark(minute)).flat();
    const [read, alone] = [await kept(told, 780), await withBatteryAlone(told, 780)];
    expect(alone.sessions).toHaveLength(2);
    expect(read.times).toEqual(alone.times);
    expect(read.sessions[1].stretches?.length).toBeGreaterThan(0);
  });

  it("keeps them through any number of changes of supply", async () => {
    const changes = Array.from(
      { length: 2100 },
      (_, n): Told => [6 + n / 60, reading(90, n % 2 ? "battery" : "external", { changed: true })],
    );
    const told = [mark(0), mark(5), changes, mark(45), mark(50)].flat();
    const [read, alone] = [await kept(told, 55), await withBatteryAlone(told, 55)];
    expect(read.overflow).toBeGreaterThan(0);
    expect(alone.sessions).toHaveLength(2);
    expect(read.times).toEqual(alone.times);
  });
});
