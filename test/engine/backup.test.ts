import { memoryStore, openData } from "@shelveslabs/data";
import { describe, expect, it } from "vitest";
import { createEngine, type CaptureSource, type EngineOptions } from "../../src/engine/engine";
import type { RestorePoint } from "../../src/engine/points";
import { KEYS } from "../../src/history/records";
import type { DataPlaces, KeyValue } from "../../src/history/storage";
import { memoryKeyValue, type MemoryKeyValue } from "../../src/platform";
import { SCENARIOS } from "../../src/testing/scenarios";
import { createSyntheticSource, seedHistory } from "../../src/testing/synthetic";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { manualTime, T0 } from "../../src/testing/time";
import { flush } from "../helpers";

const WEEK = SCENARIOS["week-of-play"];
const quiet: CaptureSource = { id: "quiet", start: () => ({ stop: () => undefined }) };

interface Start {
  readonly kv?: MemoryKeyValue;
  readonly data?: Omit<DataPlaces, "clock">;
  readonly played?: boolean;
  readonly settings?: EngineOptions["settings"];
}

async function engineOver({ kv = memoryKeyValue(), data, played = true, settings }: Start = {}) {
  const time = manualTime();
  const options: EngineOptions = {
    kv,
    storage: "memory",
    clock: time.clock,
    scheduler: time.scheduler,
    source: played ? createSyntheticSource(WEEK, time) : quiet,
    ...(played && { beforeCapture: (h, now) => seedHistory(h, WEEK, now) }),
    ...(data && { data }),
    ...(settings && { settings }),
  };
  const engine = createEngine(options);
  await engine.start();
  await flush();
  return { engine, kv, time };
}

const sessionsOf = (engine: Awaited<ReturnType<typeof engineOver>>["engine"]) =>
  engine.historyView()?.view.sessions.length ?? 0;

function settingsPlace(initial?: Record<string, unknown>) {
  let held = initial;
  return {
    get: () => held,
    set: (values: Readonly<Record<string, unknown>>) => {
      held = { ...values };
    },
    get held() {
      return held;
    },
  };
}

/** A place whose writes all fail, as a full disk. */
const full: KeyValue = {
  get: async () => undefined,
  set: async () => {
    throw new Error("disk full");
  },
  remove: async () => undefined,
};

/** A place for restore points that fills up once told to. */
function fillingPlace() {
  const kept = memoryKeyValue();
  const place = {
    full: false,
    get: (key: string) => kept.get(key),
    set: async (key: string, value: unknown) => {
      if (place.full) throw new Error("disk full");
      await kept.set(key, value);
    },
    remove: (key: string) => kept.remove(key),
  };
  return place;
}

async function backupText(start: Start = {}) {
  const { engine } = await engineOver(start);
  const file = await engine.backupFile();
  if (!file?.ok) throw new Error("no backup");
  return { file, engine };
}

describe("the full backup", () => {
  it("is named after its local day and carries the whole history", async () => {
    const { file, engine } = await backupText();
    expect(file.name).toBe("quicklayer-2026-10-15.slvault");
    const fresh = (await engineOver({ played: false })).engine;
    const preview = await fresh.previewImport(file.text);
    expect(preview).toMatchObject({ settings: false });
    expect(typeof preview === "object" && preview.sessions).toBeGreaterThan(0);
    expect(await fresh.restoreBackup(file.text)).toMatchObject({ settings: false });
    expect(sessionsOf(fresh)).toBe(sessionsOf(engine));
  });

  it("counts nothing twice when restored again", async () => {
    const { file } = await backupText();
    const fresh = (await engineOver({ played: false })).engine;
    await fresh.restoreBackup(file.text);
    expect(await fresh.restoreBackup(file.text)).toEqual({
      sessions: 0,
      daily: 0,
      malformed: 0,
      settings: false,
    });
  });

  it("brings back whole what the history kept past a month, and its last play as it was", async () => {
    const at = T0 - HOUR;
    const played = (seq: number, minutes: number, signal: object) => ({
      ...signal,
      seq,
      run: 1,
      at: at + minutes * MINUTE,
      mono: minutes * MINUTE,
    });
    const old = {
      id: "910004@1",
      appId: 910004,
      start: T0 - 60 * DAY,
      end: T0 - 60 * DAY + HOUR,
      activeMs: HOUR,
      idleMs: 0,
      uncertainMs: 0,
      interruptions: 2,
      restarts: 0,
      resumed: false,
      endReason: "stop",
      flags: {},
    };
    const kv = memoryKeyValue({
      meta: { schema: 2, nextSeq: 40, run: 1, overflow: 0, device: "e".repeat(32) },
      sessions: [old],
      raw: [
        played(30, 0, { kind: "app.start", appId: 910005 }),
        played(31, 0, { kind: "idle", state: "active" }),
        played(32, 10, { kind: "idle", state: "idle" }),
        played(33, 18, { kind: "idle", state: "active" }),
        played(34, 30, { kind: "app.stop", appId: 910005 }),
      ],
    });
    const { engine } = await engineOver({ kv, played: false, settings: { retentionDays: 90 } });
    const read = () =>
      engine.historyView()?.view.sessions.map((s) => [s.id, s.activeMs, s.interruptions]);
    const before = read();
    expect(before).toEqual([
      ["910004@1", HOUR, 2],
      ["910005@30", 30 * MINUTE, 0],
    ]);
    const file = await engine.backupFile();
    await engine.purge();
    await engine.restoreBackup(file?.ok ? file.text : "");
    expect(read()).toEqual(before);
  });

  it("brings the settings back only when asked and where the edition keeps them", async () => {
    const { file } = await backupText({ data: { settings: settingsPlace({ retentionDays: 7 }) } });
    const settings = settingsPlace();
    const fresh = (await engineOver({ played: false, data: { settings } })).engine;
    expect(await fresh.previewImport(file.text)).toMatchObject({ settings: true });
    await fresh.restoreBackup(file.text);
    expect(settings.held).toBeUndefined();
    expect(await fresh.restoreBackup(file.text, { settings: true })).toMatchObject({
      settings: true,
    });
    expect(settings.held).toEqual({ retentionDays: 7 });
  });

  it("refuses another product's file and text that is no backup", async () => {
    const { data } = await openData({ store: memoryStore(), product: "elsewhere" });
    const other = await data.exportBackup({ container: "text" });
    if (!other.ok) throw new Error(other.code);
    const { engine } = await engineOver({ played: false });
    expect(await engine.previewImport(String(other.value))).toBe("wrong-product");
    expect(await engine.restoreBackup(String(other.value))).toBe("wrong-product");
    expect(await engine.previewImport("{}")).toBe("unreadable");
  });
});

describe("restore points", () => {
  it("are not kept without a place for them", async () => {
    const { engine } = await engineOver();
    expect(await engine.restorePoints()).toBeNull();
    expect(await engine.makeRestorePoint()).toBe(false);
  });

  it("keep the five newest automatic ones and every one the user made", async () => {
    const { engine } = await engineOver({ data: { restorePoints: memoryKeyValue() } });
    expect(await engine.makeRestorePoint()).toBe(true);
    const text = engine.exportFile()?.text ?? "";
    for (let i = 0; i < 7; i++) await engine.importText(text);
    const points = (await engine.restorePoints()) ?? [];
    expect(points.filter((p) => p.made === "automatic")).toHaveLength(5);
    const [made] = points.filter((p) => p.made === "user");
    expect(made).toBeDefined();
    expect(await engine.removeRestorePoint(made?.id ?? "")).toBe(true);
    expect((await engine.restorePoints())?.some((p) => p.made === "user")).toBe(false);
  });

  it("count the five again once an automatic one is removed", async () => {
    const { engine } = await engineOver({ data: { restorePoints: memoryKeyValue() } });
    const text = engine.exportFile()?.text ?? "";
    const ids = async () => (await engine.restorePoints())?.map(({ id }) => id) ?? [];
    for (let i = 0; i < 5; i++) await engine.importText(text);
    const [newest, second, ...older] = await ids();
    expect(await engine.removeRestorePoint(second ?? "")).toBe(true);
    expect(await ids()).toEqual([newest, ...older]);
    await engine.importText(text);
    expect((await ids()).slice(1)).toEqual([newest, ...older]);
    await engine.importText(text);
    expect(await ids()).toHaveLength(5);
  });

  it("can be removed while a deletion is under way, which keeps the one it took", async () => {
    const { engine } = await engineOver({ data: { restorePoints: memoryKeyValue() } });
    const points = async () => (await engine.restorePoints()) as RestorePoint[];
    const sessions = engine.historyView()?.view.sessions ?? [];
    await engine.importText(engine.exportFile()?.text ?? "");
    const [old] = await points();
    const ids = sessions.slice(0, 1).map((s) => s.id);
    const both = [engine.removeForGood(ids), engine.removeRestorePoint(old.id)];
    expect(await Promise.all(both)).toEqual([true, true]);
    const [taken, ...others] = await points();
    expect([others.length, taken.made, taken.id === old.id]).toEqual([0, "automatic", false]);
    expect(await engine.useRestorePoint(taken.id)).toBe("restored");
    expect(sessionsOf(engine)).toBe(sessions.length);
  });

  it("bring the history back after a reset", async () => {
    const { engine } = await engineOver({ data: { restorePoints: memoryKeyValue() } });
    const before = sessionsOf(engine);
    expect(await engine.purge()).toBe(true);
    expect(sessionsOf(engine)).toBe(0);
    const [taken] = (await engine.restorePoints()) ?? [];
    expect(await engine.useRestorePoint(taken?.id ?? "")).toBe("restored");
    expect(sessionsOf(engine)).toBe(before);
  });

  it("stop an import and a reset when one cannot be saved", async () => {
    const { engine } = await engineOver({ data: { restorePoints: full } });
    const before = sessionsOf(engine);
    expect(await engine.importText(engine.exportFile()?.text ?? "")).toBe("no-restore-point");
    expect(await engine.purge()).toBe(false);
    expect(sessionsOf(engine)).toBe(before);
  });

  it("let an import, a restore and a reset go on without one once the user confirms", async () => {
    const { engine } = await engineOver({ data: { restorePoints: full } });
    const without = { withoutRestorePoint: true };
    const backup = await engine.backupFile();
    const text = backup?.ok ? backup.text : "";
    expect(await engine.importText(engine.exportFile()?.text ?? "", without)).toMatchObject({
      sessions: 0,
    });
    expect(await engine.restoreBackup(text, without)).toMatchObject({ sessions: 0 });
    expect(await engine.purge(without)).toBe(true);
    expect(sessionsOf(engine)).toBe(0);
  });

  it("stop a point from coming back until the user goes on without a new one", async () => {
    const place = fillingPlace();
    const { engine } = await engineOver({ data: { restorePoints: place } });
    const before = sessionsOf(engine);
    await engine.purge();
    const [taken] = (await engine.restorePoints()) ?? [];
    place.full = true;
    expect(await engine.useRestorePoint(taken?.id ?? "")).toBe("no-restore-point");
    expect(sessionsOf(engine)).toBe(0);
    expect(await engine.useRestorePoint(taken?.id ?? "", { withoutRestorePoint: true })).toBe(
      "restored",
    );
    expect(sessionsOf(engine)).toBe(before);
    expect(await engine.useRestorePoint("gone", { withoutRestorePoint: true })).toBe("unreadable");
  });

  it("keep the offer made at start when no new one can be saved", async () => {
    const place = fillingPlace();
    const first = await engineOver({ data: { restorePoints: place } });
    await first.engine.makeRestorePoint();
    const before = sessionsOf(first.engine);
    await first.engine.dispose();
    await first.kv.remove(KEYS.meta);
    place.full = true;

    const second = await engineOver({
      kv: first.kv,
      data: { restorePoints: place },
      played: false,
    });
    await second.engine.answerRecovery(true);
    expect(second.engine.recovery.get()).toMatchObject({ noRestorePoint: true });
    expect(second.engine.state.get().ready).toBe(false);
    await second.engine.answerRecovery(true, { withoutRestorePoint: true });
    await flush();
    expect(second.engine.recovery.get().offer).toBeNull();
    expect(sessionsOf(second.engine)).toBe(before);
  });

  it("are offered when the history no longer reads, before anything changes", async () => {
    const points = memoryKeyValue();
    const first = await engineOver({ data: { restorePoints: points } });
    await first.engine.makeRestorePoint();
    const before = sessionsOf(first.engine);
    await first.engine.dispose();
    await first.kv.remove(KEYS.meta);
    const kept = first.kv.dump();

    const second = await engineOver({
      kv: first.kv,
      data: { restorePoints: points },
      played: false,
    });
    expect(second.engine.recovery.get().offer).toMatchObject({ made: "user" });
    expect(second.engine.state.get().ready).toBe(false);
    expect(first.kv.dump()).toEqual(kept);

    await second.engine.answerRecovery(true);
    await flush();
    expect(second.engine.recovery.get().offer).toBeNull();
    expect(second.engine.state.get().ready).toBe(true);
    expect(sessionsOf(second.engine)).toBe(before);
  });
});
