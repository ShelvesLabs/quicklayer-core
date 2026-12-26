import { describe, expect, it } from "vitest";
import { createEngine } from "../../src/engine/engine";
import type { ImportPlan } from "../../src/history/plan";
import type { KeyValue } from "../../src/history/storage";
import { memoryKeyValue } from "../../src/platform";
import { DAY, HOUR } from "../../src/shared/time";
import { manualTime, T0 } from "../../src/testing/time";

const plan: ImportPlan = {
  origin: "notebook",
  sessions: [
    {
      id: "a",
      appId: 1,
      name: "Moss Valley",
      start: T0 - DAY,
      end: T0 - DAY + HOUR,
      activeMs: HOUR,
    },
  ],
  days: [],
  totals: [],
  leftOut: [],
};

async function engineWith(restorePoints: KeyValue = memoryKeyValue()) {
  const { clock, scheduler } = manualTime();
  const kv = memoryKeyValue();
  const engine = createEngine({
    kv,
    storage: "memory",
    source: null,
    clock,
    scheduler,
    data: { restorePoints },
  });
  await engine.start();
  return { engine, kv };
}

const points = async (engine: Awaited<ReturnType<typeof engineWith>>["engine"]) =>
  (await engine.restorePoints())?.length;

describe("a plan through the engine", () => {
  it("is previewed with nothing written, then added after one restore point", async () => {
    const { engine, kv } = await engineWith();
    const before = JSON.stringify(kv.dump());
    expect(engine.previewPlan(plan)).toMatchObject({ sessions: { added: 1 } });
    expect(JSON.stringify(kv.dump())).toBe(before);
    expect(await points(engine)).toBe(0);
    const { revision } = engine.state.get();
    expect(await engine.importPlan(plan)).toEqual({ sessions: 1, daily: 0, malformed: 0 });
    expect(await points(engine)).toBe(1);
    expect(engine.state.get().revision).toBeGreaterThan(revision);
    expect(engine.previewPlan(plan)).toMatchObject({ sessions: { added: 0, existing: 1 } });
  });

  it("leaves nothing when refused or with no restore point", async () => {
    const { engine, kv } = await engineWith();
    const before = JSON.stringify(kv.dump());
    expect(await engine.importPlan({ ...plan, origin: "" })).toBe("bad-origin");
    expect(await points(engine)).toBe(0);
    expect(JSON.stringify(kv.dump())).toBe(before);
    const full = { ...memoryKeyValue(), set: () => Promise.reject(new Error("disk full")) };
    const stuck = await engineWith(full);
    expect(await stuck.engine.importPlan(plan)).toBe("no-restore-point");
    expect(stuck.engine.historyView()?.view.sessions).toEqual([]);
    expect(await stuck.engine.importPlan(plan, { withoutRestorePoint: true })).toMatchObject({
      sessions: 1,
    });
  });

  it("previews QuickLayer's own file, and answers nothing before the history opens", async () => {
    const { engine } = await engineWith();
    await engine.importPlan(plan);
    const text = engine.exportFile()?.text ?? "";
    expect(engine.previewText(text)).toMatchObject({ sessions: { added: 0, existing: 1 } });
    expect(engine.previewText("{}")).toBe("unreadable");
    const { clock, scheduler } = manualTime();
    const kv = memoryKeyValue();
    const closed = createEngine({ kv, storage: "memory", source: null, clock, scheduler });
    expect(closed.previewText(text)).toBe("unreadable");
    expect(closed.previewPlan(plan)).toBeNull();
    expect(await closed.importPlan(plan)).toBe("unreadable");
  });

  it("says a cut history file is not one, however long it is", async () => {
    const { engine } = await engineWith();
    await engine.importPlan(plan);
    const [entry] = JSON.parse(engine.exportFile()?.text ?? "").entries;
    const entries = Array.from({ length: 4000 }, () => entry);
    const text = JSON.stringify({ format: "quicklayer-history", entries }, null, 2);
    expect(text.split("\n").length).toBeGreaterThan(50_000);
    const cut = text.slice(0, -100);
    expect(engine.previewText(cut)).toBe("unreadable");
    expect(await engine.importText(cut)).toBe("unreadable");
    expect(await engine.importText(cut.padEnd(17 * 1024 * 1024))).toBe("unreadable");
  });

  it("saves each table under its name and day, and takes the sessions' one back", async () => {
    const { engine } = await engineWith();
    await engine.importPlan(plan);
    const names = (["sessions", "games", "days", "devices"] as const).map(
      (table) => engine.exportCsv(table)?.name,
    );
    expect(names).toEqual([
      "quicklayer-sessions-2026-10-15.csv",
      "quicklayer-games-2026-10-15.csv",
      "quicklayer-days-2026-10-15.csv",
      "quicklayer-devices-2026-10-15.csv",
    ]);
    const text = engine.exportCsv("sessions")?.text ?? "";
    expect(engine.previewText(text)).toMatchObject({ sessions: { added: 0, existing: 1 } });
    const other = (await engineWith()).engine;
    expect(await other.importText(text)).toEqual({ sessions: 1, daily: 0, malformed: 0 });
  });
});
