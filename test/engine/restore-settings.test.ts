import { describe, expect, it } from "vitest";
import { type CaptureSource, createEngine, type Engine } from "../../src/engine/engine";
import { engineSettings, KEEP_ALL_DAYS } from "../../src/engine/settings";
import { type MemoryKeyValue, memoryKeyValue } from "../../src/platform";
import type { CaptureSignal } from "../../src/sessions/events";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { manualTime, T0 } from "../../src/testing/time";

const played = (index: number, daysAgo: number) => ({
  id: `910001@${index + 1}`,
  appId: 910001,
  start: T0 - daysAgo * DAY,
  end: T0 - daysAgo * DAY + HOUR,
  activeMs: HOUR,
  idleMs: 0,
  uncertainMs: 0,
  interruptions: 0,
  restarts: 0,
  resumed: false,
  endReason: "stop",
  flags: {},
});

/** One session every ten days for `days`. */
const historyOver = (days: number) =>
  Array.from({ length: Math.floor(days / 10) }, (_, i) => played(i, (i + 1) * 10 - 1)).reverse();

const storeOf = (sessions: readonly object[], more = {}) =>
  memoryKeyValue({
    meta: { schema: 2, nextSeq: 900, run: 1, overflow: 0, device: "e".repeat(32) },
    sessions,
    ...more,
  });

type Values = Readonly<Record<string, unknown>>;

/** An edition that keeps its settings and gives them to the engine as they change. */
async function edition(
  kv: MemoryKeyValue,
  initial: Values,
  restorePoints = memoryKeyValue(),
  source: CaptureSource | null = null,
) {
  const { clock, scheduler } = manualTime();
  const settings = {
    held: initial,
    get: () => settings.held,
    set: (values: Values) => {
      settings.held = { ...values };
      engine.updateSettings(engineSettings(values));
    },
  };
  const engine = createEngine({
    kv,
    storage: "memory",
    source,
    clock,
    scheduler,
    settings: engineSettings(initial),
    data: { settings, restorePoints },
  });
  await engine.start();
  return { engine, settings };
}

async function backupOf(kv: MemoryKeyValue, settings: Values): Promise<string> {
  const file = await (await edition(kv, settings)).engine.backupFile();
  if (!file?.ok) throw new Error("no backup");
  return file.text;
}

const heldBy = (engine: Awaited<ReturnType<typeof edition>>["engine"]) => {
  const view = engine.historyView()?.view;
  const folded = view?.daily.reduce((n, day) => n + day.sessions, 0) ?? 0;
  return { whole: view?.sessions.length ?? 0, folded };
};

describe("a backup restored with its settings", () => {
  it.each([
    [90, 90, 9],
    [365, 365, 36],
    [KEEP_ALL_DAYS, 1000, 100],
  ])("comes back whole from %i days into a history of 30", async (retentionDays, days, count) => {
    const text = await backupOf(storeOf(historyOver(days)), { retentionDays });
    const { engine, settings } = await edition(storeOf([]), { retentionDays: 30 });
    expect(await engine.restoreBackup(text, { settings: true })).toMatchObject({ settings: true });
    expect(heldBy(engine)).toEqual({ whole: count, folded: 0 });
    expect(settings.held).toEqual({ retentionDays });
    expect(engine.state.get().retentionDays).toBe(retentionDays);
  });

  it("folds under this device's settings when they were not asked for", async () => {
    const text = await backupOf(storeOf(historyOver(90)), { retentionDays: 90 });
    const { engine, settings } = await edition(storeOf([]), { retentionDays: 30 });
    await engine.restoreBackup(text);
    expect(heldBy(engine)).toEqual({ whole: 3, folded: 6 });
    expect(settings.held).toEqual({ retentionDays: 30 });
  });

  it("changes no setting when it does not read or no restore point can be saved", async () => {
    const full = memoryKeyValue();
    full.set = () => Promise.reject(new Error("disk full"));
    const text = await backupOf(storeOf(historyOver(90)), { retentionDays: 90 });
    const { engine, settings } = await edition(storeOf([]), { retentionDays: 30 }, full);
    expect(await engine.restoreBackup("{}", { settings: true })).toBe("unreadable");
    expect(await engine.restoreBackup(text, { settings: true })).toBe("no-restore-point");
    expect(settings.held).toEqual({ retentionDays: 30 });
    expect(engine.state.get().retentionDays).toBe(30);
  });

  it("goes back to the settings it had when the history cannot be written", async () => {
    const text = await backupOf(storeOf(historyOver(90)), { retentionDays: 90 });
    const kv = storeOf([]);
    const { engine, settings } = await edition(kv, { retentionDays: 30 });
    kv.set = () => Promise.reject(new Error("disk full"));
    const choice = { settings: true, withoutRestorePoint: true };
    await expect(engine.restoreBackup(text, choice)).rejects.toThrow("unavailable");
    expect(settings.held).toEqual({ retentionDays: 30 });
    expect(engine.state.get().retentionDays).toBe(30);
  });

  it("leaves the edition's other settings as it gave them, kept or undone", async () => {
    const theirs = { retentionDays: 90, hiddenGames: "910001", showCurrentSession: false };
    const text = await backupOf(storeOf([played(0, 1), played(1, 2), played(2, 3)]), theirs);
    const ours = { retentionDays: 30, hiddenGames: "", showCurrentSession: true };
    const running = {
      id: "running",
      start: (sink: (signal: CaptureSignal) => void) => {
        sink({ kind: "app.start", appId: 910002 });
        return { stop: () => undefined };
      },
    };
    const cards = (engine: Engine) => engine.rankNow().cards.map((card) => card.appId);
    const kv = storeOf([]);
    const { engine } = await edition(kv, ours, memoryKeyValue(), running);
    await engine.importText(
      (await edition(storeOf([played(0, 1), played(1, 2)]), ours)).engine.exportFile()?.text ?? "",
    );
    expect(cards(engine)).toEqual([910002, 910001]);
    const choice = { settings: true, withoutRestorePoint: true };
    const { set } = kv;
    kv.set = () => Promise.reject(new Error("disk full"));
    await engine.restoreBackup(text, choice).catch(() => undefined);
    expect(cards(engine)).toEqual([910002, 910001]);
    kv.set = set;
    expect(await engine.restoreBackup(text, choice)).toMatchObject({ settings: true });
    expect(cards(engine)).toEqual([]);
    expect(engine.state.get().retentionDays).toBe(90);
  });

  it("comes back whole when tried again after a write that failed", async () => {
    const text = await backupOf(storeOf(historyOver(90)), { retentionDays: 90 });
    const choice = { settings: true, withoutRestorePoint: true };
    for (let kept = 0; kept < 12; kept++) {
      const kv = storeOf([played(50, 2)]);
      const { engine } = await edition(kv, { retentionDays: 30 });
      const { set } = kv;
      let left = kept;
      kv.set = async (key, value) => {
        if (left-- <= 0) throw new Error("disk full");
        await set(key, value);
      };
      const failed = await engine.restoreBackup(text, choice).then(
        () => false,
        () => true,
      );
      if (failed) expect(heldBy(engine)).toEqual({ whole: 1, folded: 0 });
      kv.set = set;
      await engine.importText("{}");
      await engine.restoreBackup(text, choice);
      const whole = { whole: 10, folded: 0 };
      expect(heldBy(engine)).toEqual(whole);
      const again = await edition(memoryKeyValue(kv.dump()), { retentionDays: 90 });
      expect(heldBy(again.engine)).toEqual(whole);
    }
  });

  it("joins nothing when the settings cannot be kept", async () => {
    const text = await backupOf(storeOf(historyOver(90)), { retentionDays: 90 });
    const { engine, settings } = await edition(storeOf([]), { retentionDays: 30 });
    settings.set = () => {
      throw new Error("refused");
    };
    await expect(engine.restoreBackup(text, { settings: true })).rejects.toThrow("refused");
    expect(heldBy(engine)).toEqual({ whole: 0, folded: 0 });
    expect(engine.state.get().retentionDays).toBe(30);
  });

  it("comes back whole however it is cut, once it is restored again", async () => {
    const text = await backupOf(storeOf(historyOver(90)), { retentionDays: 90 });
    const choice = { settings: true, withoutRestorePoint: true };
    for (let kept = 0; kept < 12; kept++) {
      const kv = storeOf([]);
      const first = await edition(kv, { retentionDays: 30 });
      const { set } = kv;
      const save = first.settings.set;
      let left = kept;
      const cut = () => {
        if (left-- <= 0) throw new Error("cut");
      };
      kv.set = async (key, value) => {
        cut();
        await set(key, value);
      };
      first.settings.set = (values) => {
        cut();
        save(values);
      };
      await first.engine.restoreBackup(text, choice).catch(() => undefined);
      const again = await edition(memoryKeyValue(kv.dump()), first.settings.held);
      await again.engine.restoreBackup(text, choice);
      expect(heldBy(again.engine)).toEqual({ whole: 9, folded: 0 });
    }
  });

  it("brings a short last session its own settings kept", async () => {
    const at = (seq: number, minutes: number, signal: object) => ({
      ...signal,
      seq,
      run: 1,
      at: T0 - HOUR + minutes * MINUTE,
      mono: minutes * MINUTE,
    });
    const raw = [
      at(1, 0, { kind: "app.start", appId: 910005 }),
      at(2, 3, { kind: "app.stop", appId: 910005 }),
    ];
    const text = await backupOf(storeOf([], { raw }), { minSessionMinutes: 1 });
    const { engine } = await edition(storeOf([]), { minSessionMinutes: 5 });
    await engine.restoreBackup(text);
    expect(heldBy(engine).whole).toBe(1);
  });

  // Four minutes apart: the backup's own join decides, and one without it joins within 2.
  it.each([
    [{ mergeGapMinutes: 5 }, 2, 1],
    [{ minSessionMinutes: 5 }, 10, 2],
  ])("joins a game opened again as the backup's settings %o did", async (kept, here, whole) => {
    const at = (seq: number, minutes: number, kind: string) => ({
      kind,
      appId: 910006,
      seq,
      run: 1,
      at: T0 - HOUR + minutes * MINUTE,
      mono: minutes * MINUTE,
    });
    const raw = [
      at(1, 0, "app.start"),
      at(2, 6, "app.stop"),
      at(3, 10, "app.start"),
      at(4, 16, "app.stop"),
    ];
    const text = await backupOf(storeOf([], { raw }), kept);
    const { engine } = await edition(storeOf([]), { mergeGapMinutes: here });
    await engine.restoreBackup(text);
    expect(heldBy(engine).whole).toBe(whole);
  });
});
