import { describe, expect, it } from "vitest";
import { createEngine } from "../../src/engine/engine";
import type { CaptureSink, Engine, EngineOptions, InputSource } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import type { CaptureSignal, InputState } from "../../src/sessions/events";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { flush, manualTime, T0 } from "../helpers";

const GAME = 620;
const OTHER = 730;
const CHECKPOINT = 30 * MINUTE;
const ACCOUNT = "a".repeat(32);

/** One device: the same storage through every start of the edition. */
async function device(options: Partial<EngineOptions> = {}) {
  const kv = memoryKeyValue();
  let time = manualTime(T0);
  let sink: CaptureSink = () => undefined;
  let engine: Engine;

  async function start(at: number): Promise<void> {
    time = manualTime(at);
    engine = createEngine({
      kv,
      storage: "persistent",
      clock: time.clock,
      scheduler: time.scheduler,
      checkpointMs: CHECKPOINT,
      source: {
        id: "manual",
        start(to) {
          sink = to;
          return { stop() {} };
        },
      },
      ...options,
    });
    await engine.start();
  }

  async function emit(signal: CaptureSignal): Promise<void> {
    sink(signal);
    await flush();
  }

  await start(T0);
  return {
    kv,
    get engine() {
      return engine;
    },
    async open(appId = GAME): Promise<void> {
      await emit({ kind: "app.start", appId });
      await emit({ kind: "idle", state: "active" });
    },
    close: (appId = GAME) => emit({ kind: "app.stop", appId }),
    emitIdle: () => emit({ kind: "idle", state: "idle" }),
    /** Awake time, one checkpoint after another while a game is open. */
    async awake(ms: number): Promise<void> {
      for (let left = ms; left > 0; left -= CHECKPOINT) {
        const armed = time.pending > 0;
        time.advance(Math.min(left, CHECKPOINT));
        if (armed) await flush();
      }
    },
    async asleep(ms: number): Promise<void> {
      await emit({ kind: "suspend" });
      time.jumpWall(ms);
      await emit({ kind: "resume" });
    },
    /** The edition starts again `after` ms later; a game still open is told again. */
    async restart(after: number, game?: number): Promise<void> {
      await engine.dispose();
      await start(time.clock.now() + after);
      if (game) await emit({ kind: "app.start", appId: game, snapshot: true });
    },
    /** The device goes off with nothing closed and comes back `after` ms later. */
    powerCut: (after: number) => start(time.clock.now() + after),
    played(appId = GAME) {
      const sessions = engine.historyView()?.view.sessions ?? [];
      return sessions.filter((s) => s.appId === appId).map((s) => [s.activeMs, s.endReason]);
    },
  };
}

type Stored = { raw: unknown[]; sessions: unknown[] };

describe("a game left open for days", () => {
  it("keeps the play on both sides of a long sleep", async () => {
    const d = await device();
    await d.open();
    await d.awake(HOUR);
    await d.asleep(3 * DAY);
    await d.awake(30 * MINUTE);
    await d.close();
    const both = [
      [HOUR, "suspend"],
      [30 * MINUTE, "stop"],
    ];
    expect(d.played()).toEqual(both);

    await d.restart(7 * HOUR);
    expect(d.played()).toEqual(both);
    const stored = d.kv.dump() as Stored;
    expect([stored.sessions.length, stored.raw.length]).toEqual([2, 0]);
    await d.engine.dispose();
  });

  it("keeps every evening of a week", async () => {
    const d = await device();
    await d.open();
    for (let evening = 0; evening < 7; evening++) {
      if (evening > 0) await d.asleep(23 * HOUR);
      await d.awake(HOUR);
    }
    await d.close();
    expect(d.played().map(([activeMs]) => activeMs)).toEqual(Array(7).fill(HOUR));
    await d.engine.dispose();
  });

  it("keeps a session awake past two days whole", async () => {
    const d = await device();
    await d.open();
    await d.awake(50 * HOUR);
    await d.close();
    const [session, ...more] = d.engine.historyView()?.view.sessions ?? [];
    expect(more).toEqual([]);
    expect(session).toMatchObject({ start: T0, activeMs: 50 * HOUR, flags: {} });
    await d.engine.dispose();
  });

  it("counts the hours with no input the host sees, apart from the ones with it", async () => {
    const d = await device();
    await d.open();
    await d.awake(HOUR);
    await d.emitIdle();
    await d.awake(9 * HOUR);
    await d.close();
    const [session] = d.engine.historyView()?.view.sessions ?? [];
    expect(session).toMatchObject({ activeMs: 10 * HOUR, noInputMs: 9 * HOUR, idleMs: 0 });
    await d.engine.dispose();
  });

  it("counts a game left open with no input for a whole day", async () => {
    const d = await device();
    await d.open();
    await d.emitIdle();
    await d.awake(20 * HOUR);
    await d.close();
    const [session] = d.engine.historyView()?.view.sessions ?? [];
    expect(session).toMatchObject({ activeMs: 20 * HOUR, noInputMs: 20 * HOUR, flags: {} });
    await d.engine.dispose();
  });

  it("leaves out the time without input of a game set so", async () => {
    const d = await device({ settings: { idleLeftOut: [GAME] } });
    await d.open();
    await d.awake(HOUR);
    await d.emitIdle();
    await d.awake(9 * HOUR);
    await d.close();
    const [session] = d.engine.historyView()?.view.sessions ?? [];
    expect(session).toMatchObject({ activeMs: HOUR, idleMs: 9 * HOUR });
    expect(session).not.toHaveProperty("noInputMs");
    await d.engine.dispose();
  });

  it("splits the time by the input reading, over the host's idle state", async () => {
    let tell: (state: InputState) => void = () => undefined;
    let followed = 0;
    const input: InputSource = {
      follow(listener) {
        followed++;
        tell = listener;
        listener("active");
        return () => followed--;
      },
    };
    const d = await device({ input });
    await d.open();
    await d.emitIdle();
    await d.awake(2 * HOUR);
    tell("idle");
    await flush();
    await d.awake(3 * HOUR);
    await d.close();
    const [session] = d.engine.historyView()?.view.sessions ?? [];
    expect(session).toMatchObject({ activeMs: 5 * HOUR, noInputMs: 3 * HOUR });
    await d.engine.dispose();
    expect(followed).toBe(0);
  });

  it("stays open when another app closes", async () => {
    const d = await device();
    await d.open();
    await d.awake(49 * HOUR);
    await d.open(OTHER);
    await d.awake(20 * MINUTE);
    await d.close(OTHER);
    expect(d.engine.current()).toMatchObject({ appId: GAME, start: T0 });
    expect(d.engine.state.get().gameRunning).toBe(true);
    await d.awake(HOUR);
    await d.close();
    expect(d.played()).toEqual([[50 * HOUR + 20 * MINUTE, "stop"]]);
    expect(d.played(OTHER)).toEqual([[20 * MINUTE, "stop"]]);
    await d.engine.dispose();
  });

  it("goes on as the same session when the edition starts again", async () => {
    const d = await device();
    await d.open();
    await d.awake(49 * HOUR);
    await d.restart(MINUTE, GAME);
    await d.awake(HOUR);
    await d.close();
    const sessions = d.engine.historyView()?.view.sessions ?? [];
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ start: T0, end: T0 + 50 * HOUR + MINUTE });
    await d.engine.dispose();
  });

  it("keeps what was played when the device goes off with the game open", async () => {
    const d = await device();
    await d.open();
    await d.awake(HOUR);
    await d.asleep(3 * DAY);
    await d.awake(30 * MINUTE);
    await d.powerCut(10 * MINUTE);
    expect(d.played()).toEqual([
      [HOUR, "suspend"],
      [30 * MINUTE, "recovered"],
    ]);
    await d.engine.dispose();
  });

  it("keeps the account of a session played days after the edition started", async () => {
    const d = await device({
      account: { current: () => ACCOUNT, onChange: () => () => undefined },
    });
    await d.awake(49 * HOUR);
    await d.open();
    await d.awake(HOUR);
    await d.close();
    expect(d.engine.historyView()?.view.sessions).toMatchObject([{ account: ACCOUNT }]);
    await d.restart(7 * HOUR);
    expect((d.kv.dump() as Stored).sessions).toMatchObject([{ account: ACCOUNT }]);
    await d.engine.dispose();
  });
});
