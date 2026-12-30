import { describe, expect, it } from "vitest";
import { exportHistory } from "../../src/history/export";
import { type ExportFile, readExport } from "../../src/history/import";
import type { ImportPlan, PlannedTotal } from "../../src/history/plan";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import { DAY, HOUR } from "../../src/shared/time";
import { earlierTime } from "../../src/stats/plays";
import { T0 } from "../helpers";
import { ACCOUNT, cutAfter, HERE, holding, played, THERE } from "./changes";

const NONE = { sessions: 0, daily: 0, malformed: 0 };
const one = played("1@5", T0 - DAY);

async function historyOf(device = HERE) {
  const kv = memoryKeyValue(holding([one], { meta: { ...holding([]).meta, device } }));
  return { kv, store: await HistoryStore.open(kv) };
}

const total = (appId: number | null, hours: number, over = {}): PlannedTotal => ({
  appId,
  name: "Moss Valley",
  activeMs: hours * HOUR,
  ...over,
});

const plan = (totals: PlannedTotal[], over: Partial<ImportPlan> = {}): ImportPlan => ({
  origin: "notebook",
  sessions: [],
  days: [],
  totals,
  leftOut: [],
  ...over,
});

const hours = (store: HistoryStore) =>
  earlierTime(store.view(T0)).map((t) => [t.origin, t.appId, t.activeMs / HOUR]);

const fileOf = (store: HistoryStore) =>
  readExport(exportHistory({ view: store.view(T0), now: T0, tzOffsetMin: 0 })) as ExportFile;

describe("earlier time", () => {
  it("is kept beside the sessions, under a key of its own", async () => {
    const { kv, store } = await historyOf();
    await store.compact(T0);
    expect(kv.dump()).not.toHaveProperty("earlier");
    const { sessions, daily } = store.view(T0);
    const totals = [total(1, 40, { account: ACCOUNT }), total(2, -3), total(null, 9)];
    expect(await store.mergePlan(plan(totals), T0)).toEqual({ ...NONE, earlier: 2 });
    expect(kv.dump()).toMatchObject({ meta: { schema: 2 }, earlier: [{ appId: 1 }, { appId: 2 }] });
    const again = await HistoryStore.open(kv);
    expect(again.view(T0)).toMatchObject({ sessions, daily });
    expect(hours(again)).toEqual([
      ["notebook", 1, 40],
      ["notebook", 2, -3],
    ]);
    const before = JSON.stringify(kv.dump());
    expect(await store.mergePlan(plan(totals), T0 + HOUR)).toEqual(NONE);
    expect(JSON.stringify(kv.dump())).toBe(before);
  });

  it("holds the newest of each source, account and game, never the sum", async () => {
    const { store } = await historyOf();
    const at = (takenAt: number, spent: number, origin = "notebook") =>
      store.mergePlan(plan([total(1, spent)], { takenAt, origin }), T0);
    await at(T0 - 3 * DAY, 40);
    await at(T0 - DAY, 40);
    expect(await at(T0 - 2 * DAY, 30)).toEqual(NONE);
    expect(await at(T0 - HOUR, 25)).toEqual({ ...NONE, earlier: 1 });
    await at(T0 - DAY, 7, "ledger");
    expect(hours(store)).toEqual([
      ["notebook", 1, 25],
      ["ledger", 1, 7],
    ]);
  });

  it("goes in the file after the sessions, and joins by the newest", async () => {
    const [here, there] = [await historyOf(), await historyOf(THERE)];
    await here.store.mergePlan(plan([total(1, 40)], { takenAt: T0 - DAY }), T0);
    await there.store.mergePlan(plan([total(1, 50), total(2, 5)], { takenAt: T0 - HOUR }), T0);
    const text = exportHistory({ view: here.store.view(T0), now: T0, tzOffsetMin: 0 });
    expect(JSON.parse(text).entries.at(-1)).toEqual({
      id: "notebook/1/none",
      kind: "earlier",
      appId: 1,
      name: "Moss Valley",
      origin: "notebook",
      account: null,
      activeSeconds: 144_000,
      takenAt: "2026-10-14T12:00:00.000Z",
    });
    expect(await there.store.merge(fileOf(here.store), T0)).not.toHaveProperty("earlier");
    expect(await here.store.merge(fileOf(there.store), T0)).toMatchObject({ earlier: 2 });
    expect(hours(here.store)).toEqual(hours(there.store));
    expect(here.store.previewFile(fileOf(there.store), T0).totals).toHaveLength(2);
  });

  it("is skipped and counted in a file when a field does not check", async () => {
    const { store } = await historyOf();
    await store.mergePlan(plan([total(1, 40)]), T0);
    const doc = JSON.parse(exportHistory({ view: store.view(T0), now: T0, tzOffsetMin: 0 }));
    const good = doc.entries.at(-1);
    const wrong = [
      { appId: 0 },
      { name: 5 },
      { account: "me" },
      { origin: "A B" },
      { activeSeconds: 1.5 },
      { activeSeconds: "1" },
      { activeSeconds: 1e12 },
      { takenAt: "2026-10-15" },
      { takenAt: "9999-01-01T00:00:00Z" },
      { id: "x" },
    ].map((over) => ({ ...good, ...over }));
    const file = readExport(JSON.stringify({ ...doc, entries: [good, ...wrong] }));
    expect(file).toMatchObject({ sessions: [], malformed: wrong.length });
    expect(file?.earlier).toHaveLength(1);
  });

  it("outlives every session, and goes with a purge", async () => {
    const { kv, store } = await historyOf();
    await store.mergePlan(plan([total(1, 40)]), T0);
    const later = T0 + 900 * DAY;
    await store.compact(later);
    expect(store.view(later)).toMatchObject({ sessions: [], daily: [], earlier: [{ appId: 1 }] });
    await store.purge();
    expect(kv.dump()).not.toHaveProperty("earlier");
    expect(store.view(T0)).not.toHaveProperty("earlier");
  });

  it.each([...Array(14).keys()])("is whole or not there, cut after %i writes", async (writes) => {
    const { kv } = await historyOf();
    const store = await HistoryStore.open(cutAfter(kv, writes));
    const taken = await store.mergePlan(plan([total(1, 40)]), T0).then(
      () => 1,
      () => 0,
    );
    const again = await HistoryStore.open(kv);
    expect(hours(store)).toHaveLength(taken);
    expect(hours(again).length).toBeGreaterThanOrEqual(taken);
    expect(again.view(T0).sessions).toEqual([one]);
  });
});
