import { describe, expect, it } from "vitest";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { CaptureSignal, RawEvent } from "../../src/sessions/events";
import type { BuilderOptions } from "../../src/sessions/sessions";
import { DAY, dayIndex, HOUR, MINUTE } from "../../src/shared/time";
import { T0 } from "../helpers";

const GAME = 620;
const OTHER = 730;
const THIRD = 740;
const ACCOUNT = "a".repeat(32);

interface Play {
  readonly appId: number;
  readonly start: number;
  readonly end: number;
}

const inOrder = (plays: readonly Play[]) =>
  [...plays].sort((a, b) => a.start - b.start || a.appId - b.appId);

/** One device over the days. Its signals go to the history, compacted as each game closes, and
 *  `real` holds the hours each game ran on the device's clock, between sleeps. */
async function device(kv = memoryKeyValue()) {
  const real: Play[] = [];
  const running = new Map<number, number>();
  let store: HistoryStore;
  let wall = T0;
  let mono = 0;

  const tell = (signal: CaptureSignal) => store.append(signal, wall, mono);
  const awake = (ms: number) => {
    wall += ms;
    mono += ms;
  };
  const ended = (appId: number) => {
    real.push({ appId, start: running.get(appId) ?? wall, end: wall });
    running.delete(appId);
  };
  async function boot(): Promise<void> {
    mono = 0;
    store = await HistoryStore.open(kv);
    await store.startRun();
    await tell({ kind: "account", id: ACCOUNT });
    await store.compact(wall);
  }
  await boot();

  return {
    real,
    tell,
    awake,
    async open(appId = GAME): Promise<void> {
      running.set(appId, wall);
      await tell({ kind: "app.start", appId });
      await tell({ kind: "focus", state: "focused" });
      await tell({ kind: "idle", state: "active" });
    },
    async play(ms: number): Promise<void> {
      for (let left = ms; left > 0; left -= 30 * MINUTE) {
        awake(Math.min(left, 30 * MINUTE));
        await tell({ kind: "checkpoint" });
      }
    },
    async close(appId = GAME): Promise<void> {
      ended(appId);
      await tell({ kind: "app.stop", appId });
      await store.compact(wall);
    },
    async asleep(ms: number): Promise<void> {
      const games = [...running.keys()];
      for (const appId of games) ended(appId);
      await tell({ kind: "suspend" });
      wall += ms;
      await tell({ kind: "resume" });
      for (const appId of games) running.set(appId, wall);
    },
    async setClock(ms: number): Promise<void> {
      wall += ms;
      await tell({ kind: "checkpoint" });
    },
    async restart(after: number, clean = true): Promise<void> {
      if (clean) await store.closeRun(wall, mono);
      wall += after;
      await boot();
    },
    compact: (options: Partial<BuilderOptions>) => store.compact(wall, options),
    view: (options?: Partial<BuilderOptions>) => store.view(wall, options),
    now: () => wall,
  };
}

type Device = Awaited<ReturnType<typeof device>>;

async function evening(d: Device, games = [GAME]): Promise<void> {
  for (const appId of games) {
    await d.open(appId);
    await d.play(HOUR);
    await d.close(appId);
    d.awake(10 * MINUTE);
  }
}

async function evenings(d: Device, count: number, sleep = 22 * HOUR): Promise<void> {
  for (let n = 0; n < count; n++) {
    await evening(d);
    await d.asleep(sleep);
  }
}

/** The sessions of the last month at their hours, with their account, and the days before it. */
function expectRight(d: Device): void {
  const { sessions, daily } = d.view();
  const month = d.now() - 30 * DAY;
  expect(inOrder(sessions)).toMatchObject(
    inOrder(d.real.filter((p) => p.end >= month)).map((p) => ({ ...p, account: ACCOUNT })),
  );
  expect(inOrder(daily)).toMatchObject(
    inOrder(d.real.filter((p) => p.end < month)).map((p) => ({
      ...p,
      day: dayIndex(p.start, 0),
      activeMs: p.end - p.start,
    })),
  );
}

describe("the hours of the sessions kept, days without a restart", () => {
  it("are right for one game an evening over a month and a half", async () => {
    const d = await device();
    await evenings(d, 45);
    expect(d.view().daily.length).toBeGreaterThan(10);
    expectRight(d);
  });

  it("are right for two games a day with a sleep after each", async () => {
    const d = await device();
    for (let n = 0; n < 14; n++) {
      for (const appId of [GAME, OTHER]) {
        await evening(d, [appId]);
        await d.asleep(11 * HOUR);
      }
    }
    expectRight(d);
  });

  it("are right for three games an evening", async () => {
    const d = await device();
    for (let n = 0; n < 14; n++) {
      await evening(d, [GAME, OTHER, THIRD]);
      await d.asleep(20 * HOUR);
    }
    expectRight(d);
  });

  it("stay whole for a month when played every other day", async () => {
    const d = await device();
    await evenings(d, 30, 47 * HOUR);
    expect(d.view().sessions).toHaveLength(14);
    expectRight(d);
  });

  it("are right with a game left open for a week and another played meanwhile", async () => {
    const d = await device();
    await evenings(d, 3);
    await d.open();
    for (let n = 0; n < 7; n++) {
      await d.play(HOUR);
      if (n === 3) await evening(d, [OTHER]);
      await d.asleep(22 * HOUR);
    }
    await d.play(HOUR);
    await d.close();
    d.awake(HOUR);
    await evenings(d, 3);
    expectRight(d);
  });
});

describe("the hours of the sessions kept", () => {
  it.each([true, false])(
    "are right after the edition starts again (clean end: %s)",
    async (clean) => {
      const d = await device();
      await evenings(d, 4);
      await d.restart(MINUTE, clean);
      await evenings(d, 4);
      await d.restart(8 * HOUR, clean);
      await evenings(d, 4);
      expectRight(d);
    },
  );

  it("are right after the events an earlier version left, state first", async () => {
    // The third evening, with the sleeps before it gone from the log.
    const signals: [CaptureSignal, number, number][] = [
      [{ kind: "account", id: ACCOUNT }, 0, 0],
      [{ kind: "idle", state: "active" }, 23, 1],
      [{ kind: "resume" }, 46, 2],
      [{ kind: "app.start", appId: GAME }, 46, 2],
      [{ kind: "app.stop", appId: GAME }, 47, 3],
    ];
    const raw = signals.map(([signal, at, mono], i) => {
      const seq = i < 2 ? i * 5 + 1 : i + 10;
      return { ...signal, seq, run: 1, at: T0 + at * HOUR, mono: mono * HOUR } as RawEvent;
    });
    const kv = memoryKeyValue({ raw, meta: { schema: 2, nextSeq: 15, run: 1, overflow: 0 } });
    const store = await HistoryStore.open(kv);
    const played = { account: ACCOUNT, start: T0 + 46 * HOUR, end: T0 + 47 * HOUR };
    expect(store.view(T0 + 48 * HOUR).sessions).toMatchObject([played]);
    await store.compact(T0 + 60 * HOUR);
    expect(store.view(T0 + 60 * HOUR).sessions).toMatchObject([played]);
  });

  it.each([1, -1])("follow a clock set by %i h between games", async (hours) => {
    const d = await device();
    await evenings(d, 4);
    d.awake(2 * HOUR);
    await d.setClock(hours * HOUR);
    d.awake(HOUR);
    await evenings(d, 4);
    expectRight(d);
  });

  it.each([1, -1])("follow a clock set by %i h with a game left open", async (hours) => {
    const d = await device();
    await d.open();
    for (let night = 0; night < 10; night++) {
      await d.play(HOUR);
      if (night === 4) await d.setClock(hours * HOUR);
      await d.asleep(23 * HOUR);
    }
    await d.play(HOUR);
    await d.close();
    const { sessions } = d.view();
    expect(sessions.map((s) => s.start)).toEqual(d.real.map((p) => p.start));
    expect(sessions.map((s) => s.activeMs)).toEqual(Array(11).fill(HOUR));
  });

  it("are right again once a clock years ahead is set back", async () => {
    const d = await device();
    await d.setClock(1000 * DAY);
    await evening(d);
    await d.setClock(-1000 * DAY);
    await evenings(d, 4);
    expectRight(d);
  });

  it("count an idle player's first minutes once, however often the history compacts", async () => {
    const idle = { idleCountedMs: 10 * MINUTE };
    const d = await device();
    await d.tell({ kind: "idle", state: "idle" });
    await d.asleep(22 * HOUR);
    d.awake(2 * MINUTE);
    await d.tell({ kind: "app.start", appId: GAME });
    await d.tell({ kind: "focus", state: "focused" });
    d.awake(7 * HOUR);
    const [before] = d.view(idle).open;
    for (let n = 0; n < 3; n++) {
      await d.compact(idle);
      expect(d.view(idle).open).toEqual([before]);
    }
    await d.tell({ kind: "idle", state: "active" });
    await d.tell({ kind: "idle", state: "idle" });
    for (let n = 1; n <= 3; n++) {
      d.awake(7 * HOUR);
      await d.compact(idle);
      expect(d.view(idle).open[0].activeMs).toBe(before.activeMs + 10 * MINUTE);
    }
  });
});
