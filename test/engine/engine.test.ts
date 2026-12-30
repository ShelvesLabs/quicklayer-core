import { explain } from "../../src/explanation/explain";
import { describe, expect, it } from "vitest";
import { createSyntheticSource } from "../../src/testing/synthetic";
import { SCENARIOS } from "../../src/testing/scenarios";
import { seedHistory } from "../../src/testing/synthetic";
import { createEngine, DEFAULT_CHECKPOINT_MS } from "../../src/engine/engine";
import type { CaptureSink, CaptureSource } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import { MINUTE, SECOND } from "../../src/shared/time";
import { flush } from "../helpers";
import { manualTime, T0 } from "../helpers";

/** A source the test drives by hand. */
function manualSource() {
  let sink: CaptureSink | null = null;
  let starts = 0;
  const source: CaptureSource = {
    id: "manual",
    start(s) {
      sink = s;
      starts++;
      return {
        stop: () => {
          sink = null;
        },
      };
    },
  };
  return {
    source,
    emit: (...args: Parameters<CaptureSink>) => sink?.(...args),
    get listening() {
      return sink !== null;
    },
    get starts() {
      return starts;
    },
  };
}

/** An engine that saw the same game played twice for 6 minutes, this far apart. */
async function twoPlays(apartMs: number) {
  const time = manualTime(T0);
  const src = manualSource();
  const engine = createEngine({
    kv: memoryKeyValue(),
    storage: "memory",
    clock: time.clock,
    scheduler: time.scheduler,
    source: src.source,
  });
  await engine.start();
  for (const gap of [0, apartMs]) {
    time.advance(gap);
    src.emit({ kind: "app.start", appId: 1 });
    await flush();
    time.advance(6 * MINUTE);
    src.emit({ kind: "app.stop", appId: 1 });
    await flush();
  }
  return { engine, time };
}

describe("engine", () => {
  it("says a signal could not be stored until one is", async () => {
    const time = manualTime(T0);
    const kv = memoryKeyValue();
    const manual = manualSource();
    const engine = createEngine({
      kv,
      storage: "persistent",
      clock: time.clock,
      scheduler: time.scheduler,
      source: manual.source,
    });
    await engine.start();
    const set = kv.set.bind(kv);
    kv.set = async () => {
      throw new Error("disk full");
    };
    manual.emit({ kind: "app.start", appId: 7 });
    await flush();
    expect(engine.state.get().saveFailed).toBe(true);
    kv.set = set;
    manual.emit({ kind: "focus", state: "focused" });
    await flush();
    expect(engine.state.get().saveFailed).toBe(false);
    await engine.dispose();
  });

  it("starts, seeds a scenario and ranks it", async () => {
    const time = manualTime(T0);
    const scenario = SCENARIOS["week-of-play"];
    const engine = createEngine({
      kv: memoryKeyValue(),
      storage: "memory",
      clock: time.clock,
      scheduler: time.scheduler,
      source: createSyntheticSource(scenario, time),
      beforeCapture: (h, now) => seedHistory(h, scenario, now),
    });
    await engine.start();
    expect(engine.state.get()).toMatchObject({
      ready: true,
      capture: "running",
      gameRunning: true,
      sourceId: "synthetic:week-of-play",
    });
    expect(engine.rankNow().cards.map((c) => c.name)).toEqual([
      "Sunpatch Farm",
      "Starfall Tactics",
      "Moss Valley",
    ]);
    await engine.dispose();
  });

  it("without a source: capture unavailable, ranking empty", async () => {
    const time = manualTime(T0);
    const engine = createEngine({
      kv: memoryKeyValue(),
      storage: "memory",
      source: null,
      clock: time.clock,
      scheduler: time.scheduler,
    });
    expect(engine.rankNow().empty).toBe("no-data");
    await engine.start();
    expect(engine.state.get().capture).toBe("unavailable");
    await engine.dispose();
  });

  it("stays within the in-game wakeup budget (at most one per 30 s)", async () => {
    const time = manualTime(T0);
    const src = manualSource();
    const engine = createEngine({
      kv: memoryKeyValue(),
      storage: "memory",
      clock: time.clock,
      scheduler: time.scheduler,
      source: src.source,
    });
    await engine.start();
    expect(time.pending).toBe(0);
    src.emit({ kind: "app.start", appId: 1 });
    await flush();
    expect(time.pending).toBe(1);
    const windowMs = 120 * SECOND;
    for (let t = 0; t < 60 * MINUTE; t += windowMs) {
      const before = time.wakeups;
      time.advance(windowMs);
      await flush();
      expect(time.wakeups - before).toBeLessThanOrEqual(windowMs / (30 * SECOND));
    }
    // The next checkpoint is armed after the previous write settles, so a few may slip past the hour.
    expect(time.wakeups).toBeGreaterThanOrEqual((60 * MINUTE) / DEFAULT_CHECKPOINT_MS - 2);
    expect(time.wakeups).toBeLessThanOrEqual((60 * MINUTE) / DEFAULT_CHECKPOINT_MS);
    src.emit({ kind: "app.stop", appId: 1 });
    await flush();
    expect(time.pending).toBe(0);
    await engine.dispose();
  });

  it("never schedules a checkpoint closer than one minute", async () => {
    const time = manualTime(T0);
    const src = manualSource();
    const engine = createEngine({
      kv: memoryKeyValue(),
      storage: "memory",
      clock: time.clock,
      scheduler: time.scheduler,
      source: src.source,
      checkpointMs: 1000,
    });
    await engine.start();
    src.emit({ kind: "app.start", appId: 1 });
    await flush();
    time.advance(59 * SECOND);
    expect(time.wakeups).toBe(0);
    await engine.dispose();
  });

  it("recovers a session across a crash using the checkpoints in storage", async () => {
    const kv = memoryKeyValue();
    const time = manualTime(T0);
    const first = manualSource();
    const a = createEngine({
      kv,
      storage: "persistent",
      clock: time.clock,
      scheduler: time.scheduler,
      source: first.source,
    });
    await a.start();
    first.emit({ kind: "app.start", appId: 1, name: "Alpha" });
    await flush();
    time.advance(40 * MINUTE);
    await flush();
    // Crash: the engine is never disposed. A new one boots on the same storage.
    const second = manualSource();
    time.advance(3 * MINUTE);
    const b = createEngine({
      kv,
      storage: "persistent",
      clock: time.clock,
      scheduler: time.scheduler,
      source: second.source,
    });
    await b.start();
    second.emit({ kind: "app.start", appId: 1, snapshot: true });
    await flush();
    const [card] = b.rankNow().cards;
    expect(card).toMatchObject({ kind: "current", appId: 1, name: "Alpha" });
    // Idle state was never reported and the restart gap is a guess: the card says "about".
    expect(explain(card.evidence, card.place)).toBe("About 43 min so far");
    await b.dispose();
  });

  it("reads a game replayed after a restart from the previous run's end, not its first start", async () => {
    const kv = memoryKeyValue();
    const time = manualTime(T0);
    const first = manualSource();
    const a = createEngine({
      kv,
      storage: "persistent",
      clock: time.clock,
      scheduler: time.scheduler,
      source: first.source,
    });
    await a.start();
    first.emit({ kind: "app.start", appId: 1, name: "Alpha" });
    first.emit({ kind: "idle", state: "active" });
    await flush();
    time.advance(10 * MINUTE);
    await a.dispose();
    time.advance(2 * MINUTE);
    const second = manualSource();
    const b = createEngine({
      kv,
      storage: "persistent",
      clock: time.clock,
      scheduler: time.scheduler,
      source: second.source,
    });
    await b.start();
    second.emit({ kind: "app.start", appId: 1, name: "Alpha" }, T0);
    second.emit({ kind: "idle", state: "active" });
    await flush();
    time.advance(10 * MINUTE);
    second.emit({ kind: "app.stop", appId: 1 });
    await flush();
    const [session] = b.detail(1, "today").sessions;
    expect(session.activeMs).toBe(22 * MINUTE);
    expect(session.flags.endUncertain).toBeUndefined();
    await b.dispose();
  });

  it("pauses and resumes capture, and purges history", async () => {
    const time = manualTime(T0);
    const src = manualSource();
    const engine = createEngine({
      kv: memoryKeyValue(),
      storage: "memory",
      clock: time.clock,
      scheduler: time.scheduler,
      source: src.source,
    });
    await engine.start();
    src.emit({ kind: "app.start", appId: 1 });
    await flush();
    time.advance(90 * MINUTE);
    src.emit({ kind: "app.stop", appId: 1 });
    await flush();
    expect(engine.state.get().sessions30).toBe(1);

    await engine.setPaused(true);
    expect(engine.state.get()).toMatchObject({ paused: true, capture: "paused" });
    expect(src.listening).toBe(false);
    expect(time.pending).toBe(0);
    await engine.setPaused(false);
    expect(engine.state.get()).toMatchObject({ paused: false, capture: "running" });
    expect(src.starts).toBe(2);

    await engine.purge();
    expect(engine.state.get().sessions30).toBe(0);
    expect(engine.rankNow().empty).toBe("no-data");
    await engine.dispose();
  });

  it("applies the minimum session length from settings", async () => {
    const time = manualTime(T0);
    const src = manualSource();
    const engine = createEngine({
      kv: memoryKeyValue(),
      storage: "memory",
      clock: time.clock,
      scheduler: time.scheduler,
      source: src.source,
    });
    await engine.start();
    src.emit({ kind: "app.start", appId: 1 });
    await flush();
    time.advance(3 * MINUTE);
    src.emit({ kind: "app.stop", appId: 1 });
    await flush();
    expect(engine.state.get().sessions30).toBe(0);
    engine.updateSettings({ minSessionMinutes: 2 });
    expect(engine.state.get().sessions30).toBe(1);
    await engine.dispose();
  });

  it.each([
    [2, 3, 2],
    [5, 3, 1],
    [0, 1.5, 2],
    [0, 0.5, 1],
    [20, 11, 2],
    [20, 9, 1],
  ])(
    "joins plays with %s minutes set when %s minutes apart into %s sessions",
    async (gap, apart, sessions) => {
      const { engine } = await twoPlays(apart * MINUTE);
      engine.updateSettings({ mergeGapMinutes: gap });
      expect(engine.state.get().sessions30).toBe(sessions);
      await engine.dispose();
    },
  );

  it("joins plays up to 2 minutes apart until the setting is given", async () => {
    const near = await twoPlays(2 * MINUTE);
    const far = await twoPlays(3 * MINUTE);
    expect([near.engine.state.get().sessions30, far.engine.state.get().sessions30]).toEqual([1, 2]);
    await Promise.all([near.engine.dispose(), far.engine.dispose()]);
  });

  it("dispose stops the source, clears the timer and ends the run cleanly", async () => {
    const kv = memoryKeyValue();
    const time = manualTime(T0);
    const src = manualSource();
    const engine = createEngine({
      kv,
      storage: "memory",
      clock: time.clock,
      scheduler: time.scheduler,
      source: src.source,
    });
    await engine.start();
    src.emit({ kind: "app.start", appId: 1 });
    await flush();
    expect(time.pending).toBe(1);
    const done = engine.dispose();
    expect(time.pending).toBe(0);
    expect(src.listening).toBe(false);
    await done;
    await engine.dispose();
    const raw = kv.dump().raw as { kind: string }[];
    expect(raw[raw.length - 1].kind).toBe("run.stop");
  });

  it("after the run stop, a signal on its way reads and stores nothing, and no older copy lands", async () => {
    const kv = memoryKeyValue();
    let gate: Promise<void> | null = null;
    let open = () => {};
    const held = {
      ...kv,
      set: async (key: string, value: unknown) => {
        if (gate) await gate;
        return kv.set(key, value);
      },
    };
    const time = manualTime(T0);
    const src = manualSource();
    let reads = 0;
    const engine = createEngine({
      kv: held,
      storage: "memory",
      clock: time.clock,
      scheduler: time.scheduler,
      source: src.source,
      battery: {
        current: () => {
          reads += 1;
          return { state: "discharging", level: 80 };
        },
      },
    });
    await engine.start();
    gate = new Promise((resolve) => {
      open = resolve;
    });
    src.emit({ kind: "app.start", appId: 1 });
    await flush();
    const done = engine.dispose();
    src.emit({ kind: "app.stop", appId: 1 });
    gate = null;
    open();
    await done;
    const stored = kv.dump() as { raw: { kind: string }[]; meta: { nextSeq: number } };
    // The start's own sample, taken before the teardown; none for the stop.
    expect(reads).toBe(1);
    expect(stored.raw.map((e) => e.kind)).not.toContain("app.stop");
    expect(stored.raw[stored.raw.length - 1].kind).toBe("run.stop");
    expect(stored.meta.nextSeq).toBe(stored.raw.length + 1);
  });

  it("clamps late timestamps from a source to now", async () => {
    const time = manualTime(T0);
    const src = manualSource();
    const engine = createEngine({
      kv: memoryKeyValue(),
      storage: "memory",
      clock: time.clock,
      scheduler: time.scheduler,
      source: src.source,
    });
    await engine.start();
    src.emit({ kind: "app.start", appId: 1 }, T0 + 60 * MINUTE);
    src.emit({ kind: "idle", state: "active" });
    await flush();
    time.advance(10 * MINUTE);
    expect(explain(engine.rankNow().cards[0].evidence, engine.rankNow().cards[0].place)).toBe(
      "10 min so far",
    );
    await engine.dispose();
  });

  describe("a session without input", () => {
    function counted() {
      const kv = memoryKeyValue();
      let rawWrites = 0;
      const counting = {
        ...kv,
        set: (key: string, value: unknown) => {
          if (key === "raw") rawWrites++;
          return kv.set(key, value);
        },
      };
      const time = manualTime(T0);
      const src = manualSource();
      const engine = createEngine({
        kv: counting,
        storage: "memory",
        clock: time.clock,
        scheduler: time.scheduler,
        source: src.source,
      });
      return { engine, src, time, kv, writes: () => rawWrites };
    }

    it("counts six minutes in a menu, idle after ten seconds", async () => {
      const { engine, src, time } = counted();
      await engine.start();
      src.emit({ kind: "app.start", appId: 1 });
      src.emit({ kind: "idle", state: "active" });
      await flush();
      time.advance(10 * SECOND);
      src.emit({ kind: "idle", state: "idle" });
      await flush();
      time.advance(6 * MINUTE - 10 * SECOND);
      await flush();
      src.emit({ kind: "app.stop", appId: 1 });
      await flush();
      expect(engine.detail(1, "today").sessions[0]?.activeMs).toBe(6 * MINUTE);
      await engine.dispose();
    });

    it("writes the log at the checkpoints and the stop, not at each idle change", async () => {
      const { engine, src, time, kv, writes } = counted();
      await engine.start();
      src.emit({ kind: "app.start", appId: 1 });
      await flush();
      const before = writes();
      const states = Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? "active" : "idle"));
      for (const state of states) {
        src.emit({ kind: "idle", state });
        time.advance(10 * SECOND);
        await flush();
      }
      expect(writes() - before).toBe(1);
      src.emit({ kind: "app.stop", appId: 1 });
      await flush();
      const stored = kv.dump() as { raw: { kind: string }[] };
      expect(stored.raw.filter((e) => e.kind === "idle")).toHaveLength(30);
      await engine.dispose();
    });

    it("keeps an idle change held at a backup and at the teardown", async () => {
      const { engine, src, kv } = counted();
      await engine.start();
      src.emit({ kind: "app.start", appId: 1 });
      src.emit({ kind: "idle", state: "idle" });
      await flush();
      const kinds = () => (kv.dump() as { raw: { kind: string }[] }).raw.map((e) => e.kind);
      expect(kinds()).not.toContain("idle");
      await engine.backupFile();
      expect(kinds()).toContain("idle");
      src.emit({ kind: "idle", state: "active" });
      await flush();
      await engine.dispose();
      expect(kinds().slice(-2)).toEqual(["idle", "run.stop"]);
    });
  });

  describe("battery", () => {
    type Reading = { state: string; level?: number } | null;
    const on = (level: number): Reading => ({ state: "discharging", level });

    function powered(readings: Reading[]) {
      const time = manualTime(T0);
      const src = manualSource();
      const kv = memoryKeyValue();
      let reads = 0;
      const engine = createEngine({
        kv,
        storage: "memory",
        clock: time.clock,
        scheduler: time.scheduler,
        source: src.source,
        battery: { current: () => readings[Math.min(reads++, readings.length - 1)] },
      });
      const samples = () =>
        (kv.dump().raw as { kind: string; level?: number }[])
          .filter((e) => e.kind === "battery")
          .map((e) => e.level);
      return { engine, src, time, samples, reads: () => reads };
    }

    /** Six minutes of one game: a start, the checkpoint at five minutes, a stop. */
    async function play(readings: Reading[]) {
      const { engine, src, time, samples } = powered(readings);
      await engine.start();
      src.emit({ kind: "app.start", appId: 1 });
      src.emit({ kind: "idle", state: "active" });
      await flush();
      time.advance(6 * MINUTE);
      await flush();
      src.emit({ kind: "app.stop", appId: 1 });
      await flush();
      const battery = engine.detail(1, "today").sessions[0].battery;
      await engine.dispose();
      return { battery, samples: samples() };
    }

    it("reads at the start, each checkpoint, a resume and the end", async () => {
      const { engine, src, time, samples, reads } = powered([
        on(80),
        on(78),
        on(77),
        on(75),
        on(74),
      ]);
      await engine.start();
      src.emit({ kind: "app.start", appId: 1 });
      src.emit({ kind: "idle", state: "active" });
      await flush();
      time.advance(6 * MINUTE);
      src.emit({ kind: "suspend" });
      await flush();
      time.jumpWall(20 * MINUTE);
      src.emit({ kind: "resume" });
      await flush();
      time.advance(6 * MINUTE);
      await flush();
      src.emit({ kind: "app.stop", appId: 1 });
      await flush();
      expect(samples()).toEqual([80, 78, 77, 75, 74]);
      expect(reads()).toBe(5);
      expect(time.wakeups).toBe(2);
      expect(engine.detail(1, "today").sessions[0].battery).toEqual({
        state: "discharge",
        from: 80,
        to: 74,
      });
      await engine.dispose();
    });

    it("reads a charge on the charger and on external power at a full level", async () => {
      const charged = await play([on(40), { state: "charging", level: 46 }]);
      expect(charged.battery).toEqual({ state: "charge", from: 40, to: 46 });
      const docked = await play([{ state: "external", level: 100 }]);
      expect(docked.battery).toEqual({ state: "charge", from: 100, to: 100 });
    });

    it("records nothing without a reading or a level", async () => {
      expect(await play([null])).toEqual({ battery: undefined, samples: [] });
      expect(await play([{ state: "external" }])).toEqual({ battery: undefined, samples: [] });
    });

    it("samples a start delivered twice once", async () => {
      const { engine, src, samples } = powered([on(50)]);
      await engine.start();
      src.emit({ kind: "app.start", appId: 1 }, T0);
      src.emit({ kind: "app.start", appId: 1 }, T0);
      await flush();
      expect(samples()).toEqual([50]);
      await engine.dispose();
    });
  });

  it("exports under a dated name and imports once", async () => {
    // 01:30 UTC is still the day before in São Paulo.
    const time = manualTime(T0 + 13 * 60 * MINUTE + 30 * MINUTE);
    const clock = { ...time.clock, tzOffsetMin: () => 180, timeZone: () => "America/Sao_Paulo" };
    const make = (source: CaptureSource | null) =>
      createEngine({
        kv: memoryKeyValue(),
        storage: "memory",
        clock,
        scheduler: time.scheduler,
        source,
      });
    const src = manualSource();
    const first = make(src.source);
    expect(first.exportFile()).toBeNull();
    await first.start();
    src.emit({ kind: "app.start", appId: 7, name: "Tide Runner" });
    src.emit({ kind: "idle", state: "active" });
    await flush();
    time.advance(30 * MINUTE);
    src.emit({ kind: "app.stop", appId: 7 });
    await flush();
    const file = first.exportFile();
    expect(file?.name).toBe("quicklayer-history-2026-10-15.json");
    expect(JSON.parse(file?.text ?? "")).toMatchObject({
      timeZone: "America/Sao_Paulo",
      utcOffsetMinutes: -180,
      entries: [{ appId: 7, activeSeconds: 1800 }],
    });

    const second = make(null);
    await second.start();
    const revision = () => second.state.get().revision;
    const before = revision();
    expect(await second.importText("{}")).toBe("unreadable");
    expect(await second.importText(file?.text ?? "")).toMatchObject({ sessions: 1 });
    expect(revision()).toBe(before + 1);
    expect(second.summary("week")).toMatchObject({ sessions: 1, activeMs: 30 * MINUTE });
    expect(await second.importText(file?.text ?? "")).toMatchObject({ sessions: 0 });
    expect(revision()).toBe(before + 1);
    await first.dispose();
    await second.dispose();
  });
});
