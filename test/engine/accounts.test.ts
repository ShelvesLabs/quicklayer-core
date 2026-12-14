import { describe, expect, it } from "vitest";
import {
  type AccountSource,
  type CaptureSink,
  type CaptureSource,
  createEngine,
} from "../../src/engine/engine";
import { type EngineSettings, KEEP_ALL_DAYS } from "../../src/engine/settings";
import { memoryKeyValue } from "../../src/platform";
import { DAY, MINUTE } from "../../src/shared/time";
import { flush, manualTime, T0 } from "../helpers";

const A = "a".repeat(32);
const B = "b".repeat(32);

function manualSource() {
  let sink: CaptureSink | null = null;
  const source: CaptureSource = {
    id: "manual",
    start(s) {
      sink = s;
      return {
        stop: () => {
          sink = null;
        },
      };
    },
  };
  return { source, emit: (...args: Parameters<CaptureSink>) => sink?.(...args) };
}

function signedIn(names: Record<string, string> = {}) {
  let id: string | null = A;
  const listeners = new Set<(next: string | null) => void>();
  const account: AccountSource = {
    current: () => id,
    name: () => (id ? (names[id] ?? null) : null),
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const switchTo = (next: string) => {
    id = next;
    for (const listener of [...listeners]) listener(next);
  };
  return { account, switchTo };
}

async function engineWith(options: {
  names?: Record<string, string>;
  settings?: Partial<EngineSettings>;
  kv?: ReturnType<typeof memoryKeyValue>;
}) {
  const time = manualTime(T0);
  const src = manualSource();
  const kv = options.kv ?? memoryKeyValue();
  const { account, switchTo } = signedIn(options.names);
  const engine = createEngine({
    kv,
    storage: "persistent",
    source: src.source,
    clock: time.clock,
    scheduler: time.scheduler,
    account,
    settings: options.settings,
    data: { restorePoints: memoryKeyValue() },
  });
  await engine.start();
  await flush();
  const play = async (appId: number, minutes = 30) => {
    const start = time.clock.now();
    src.emit({ kind: "app.start", appId, name: `Game ${appId}` }, start);
    src.emit({ kind: "idle", state: "active" }, start);
    await flush();
    time.advance(minutes * MINUTE);
    src.emit({ kind: "app.stop", appId }, time.clock.now());
    await flush();
  };
  return { engine, kv, time, play, switchTo };
}

describe("accounts in the history", () => {
  it("lists the accounts with play in the order each first played", async () => {
    const { engine, play, switchTo } = await engineWith({});
    expect(engine.accounts()).toEqual([]);
    await play(1);
    switchTo(B);
    await play(2);
    switchTo(A);
    await play(3);
    expect(engine.accounts()).toEqual([A, B]);
    expect(engine.summary("today", { account: B }).games.map((g) => g.appId)).toEqual([2]);
    expect(
      engine
        .summary("today", "signed-in")
        .games.map((g) => g.appId)
        .sort(),
    ).toEqual([1, 3]);
    await engine.dispose();
  });

  it("keeps the chosen scope with the history, through a pause", async () => {
    const { engine, kv } = await engineWith({});
    expect(engine.state.get().scope).toBe("signed-in");
    await engine.chooseScope({ account: B });
    await engine.setPaused(true);
    await engine.dispose();
    const again = await engineWith({ kv });
    expect(again.engine.state.get().scope).toEqual({ account: B });
    expect(again.engine.state.get().paused).toBe(true);
    await again.engine.dispose();
  });

  it("keeps each account's name on this device only, and forgets them with the history", async () => {
    const { engine, kv, play, switchTo } = await engineWith({ names: { A: "x", [B]: " Bia " } });
    expect(engine.state.get().accountNames).toEqual({});
    switchTo(B);
    await play(1);
    expect(engine.state.get().accountNames).toEqual({ [B]: "Bia" });
    expect(await kv.get("account-names")).toEqual({ [B]: "Bia" });
    const backup = await engine.backupFile();
    expect(backup?.ok && backup.text.includes("Bia")).toBe(false);
    expect(engine.exportFile()?.text.includes("Bia")).toBe(false);
    await engine.purge({ withoutRestorePoint: true });
    expect(engine.state.get().accountNames).toEqual({});
    expect(await kv.get("account-names")).toBeUndefined();
    await engine.dispose();
  });

  it("reads back only well-formed names", async () => {
    const kv = memoryKeyValue();
    await kv.set("account-names", { [A]: "Ana", [B]: 3, short: "x", [A.toUpperCase()]: "y" });
    const { engine } = await engineWith({ kv });
    expect(engine.state.get().accountNames).toEqual({ [A]: "Ana" });
    await engine.dispose();
  });
});

describe("the history's size and length", () => {
  it("measures the history once it opens and after each game", async () => {
    const { engine, play } = await engineWith({});
    const opened = engine.state.get().historyBytes;
    expect(opened).toBeGreaterThan(0);
    await play(1);
    expect(engine.state.get().historyBytes).toBeGreaterThan(opened);
    await engine.dispose();
  });

  it("keeps a session whole for a year, and folds it within a month by default", async () => {
    const kept = async (settings: Partial<EngineSettings>) => {
      const { engine, time, play } = await engineWith({ settings });
      await play(1);
      time.advance(200 * DAY);
      await play(2);
      const sessions = engine.historyView()?.view.sessions.map((s) => s.appId);
      await engine.dispose();
      return sessions;
    };
    expect(await kept({ retentionDays: 365 })).toEqual([1, 2]);
    expect(await kept({ retentionDays: KEEP_ALL_DAYS })).toEqual([1, 2]);
    expect(await kept({})).toEqual([2]);
  });

  it("keeps the daily totals past two years only when everything is kept", async () => {
    const totals = async (settings: Partial<EngineSettings>) => {
      const { engine, time, play } = await engineWith({ settings });
      await play(1);
      time.advance(800 * DAY);
      await play(2);
      const view = engine.historyView()?.view;
      await engine.dispose();
      return [...(view?.sessions ?? []), ...(view?.daily ?? [])].map((r) => r.appId).sort();
    };
    expect(await totals({ retentionDays: KEEP_ALL_DAYS })).toEqual([1, 2]);
    expect(await totals({ retentionDays: 365 })).toEqual([2]);
  });
});
