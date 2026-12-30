import { describe, expect, it } from "vitest";
import { exportCsv } from "../../src/history/csv-export";
import { exportHistory } from "../../src/history/export";
import { type ExportFile, readExport } from "../../src/history/import";
import { previewFile } from "../../src/history/preview";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import { DAY, HOUR } from "../../src/shared/time";
import { T0 } from "../helpers";
import { ACCOUNT, HERE, holding, played, THERE } from "./changes";

const NONE = { sessions: 0, daily: 0, malformed: 0 };
const one = played("1@5", T0 - DAY);

async function historyOf(device = HERE, policy = {}) {
  const sessions = device === HERE ? [one] : [];
  const kv = memoryKeyValue(holding(sessions, { meta: { ...holding([]).meta, device } }));
  return { kv, store: await HistoryStore.open(kv, { policy }) };
}

const textOf = (store: HistoryStore, now = T0) =>
  exportHistory({ view: store.view(now), now, tzOffsetMin: 0 });
const fileOf = (store: HistoryStore) => readExport(textOf(store)) as ExportFile;
const states = (store: HistoryStore) =>
  store.view(T0).notes?.states.map((s) => [s.appId, s.state]) ?? [];

describe("the states in a history file", () => {
  it("go at its top, the cleared ones too, and no note goes with them", async () => {
    const { store } = await historyOf();
    const plain = Object.keys(JSON.parse(textOf(store)));
    expect(plain).not.toContain("states");
    await store.setGameState(1, "playing", ACCOUNT, T0 - HOUR);
    await store.setGameState(2, "wanted", undefined, T0 - HOUR);
    await store.setGameState(2, null, undefined, T0);
    await store.setNote({ appId: 1, account: ACCOUNT }, "of the game", T0);
    await store.setNote({ session: one.id }, "of the session", T0);
    const text = textOf(store);
    const doc = JSON.parse(text);
    expect(Object.keys(doc)).toEqual([...plain.slice(0, -1), "states", "entries"]);
    expect(doc.states).toEqual([
      {
        appId: 1,
        account: ACCOUNT,
        state: "playing",
        id: `${HERE}/r900`,
        at: "2026-10-15T11:00:00.000Z",
      },
      { appId: 2, state: null, id: `${HERE}/r902`, at: "2026-10-15T12:00:00.000Z" },
    ]);
    expect(text).not.toContain("of the");
    for (const table of ["sessions", "days"] as const)
      expect(exportCsv({ view: store.view(T0), now: T0, tzOffsetMin: 0 }, table)).not.toMatch(
        /playing|of the/,
      );
  });

  it("join by game and account, the newest holding, and the answer counts them", async () => {
    const [here, there] = [await historyOf(), await historyOf(THERE)];
    await here.store.setGameState(1, "playing", ACCOUNT, T0 - DAY);
    await there.store.setGameState(1, "finished", ACCOUNT, T0 - HOUR);
    await there.store.setGameState(2, "wanted", ACCOUNT, T0 - HOUR);
    const brought = fileOf(there.store);
    expect(here.store.previewFile(brought, T0)).toMatchObject({ states: 2 });
    expect(previewFile(brought, here.store.view(T0), { now: T0 })).toMatchObject({ states: 2 });
    expect(await here.store.merge(brought, T0)).toEqual({ ...NONE, states: 2 });
    expect(states(here.store)).toEqual([
      [1, "finished"],
      [2, "wanted"],
    ]);
    expect(await here.store.merge(brought, T0)).toEqual(NONE);
    expect(here.store.previewFile(brought, T0)).not.toHaveProperty("states");
    expect(await there.store.merge(fileOf(here.store), T0)).toEqual({ ...NONE, sessions: 1 });
    expect(here.kv.dump().notes).toEqual(there.kv.dump().notes);
  });

  it("stay cleared when an older file still has them, and clear them elsewhere", async () => {
    const [here, there] = [await historyOf(), await historyOf(THERE)];
    await here.store.setGameState(1, "playing", ACCOUNT, T0 - DAY);
    await there.store.merge(fileOf(here.store), T0);
    await here.store.setGameState(1, null, ACCOUNT, T0);
    expect(await here.store.merge(fileOf(there.store), T0)).toEqual(NONE);
    expect(states(here.store)).toEqual([]);
    expect(await there.store.merge(fileOf(here.store), T0)).toEqual({ ...NONE, states: 1 });
    expect(states(there.store)).toEqual([]);
  });

  it("are skipped and counted when a field does not check", async () => {
    const { store } = await historyOf();
    await store.setGameState(1, "playing", ACCOUNT, T0);
    const doc = JSON.parse(textOf(store));
    const [good] = doc.states;
    const wrong = [
      { appId: 0 },
      { account: "me" },
      { state: "done" },
      { state: undefined },
      { id: "r5" },
      { at: T0 },
      { at: "2026-10-15" },
      { at: "9999-01-01T00:00:00Z" },
    ].map((over) => ({ ...good, ...over }));
    const file = readExport(JSON.stringify({ ...doc, states: [good, ...wrong, 5, null] }));
    expect(file).toMatchObject({ sessions: [{}], malformed: wrong.length + 2 });
    expect(file?.notes).toEqual([{ kind: "state", ...good, at: T0 }]);
    expect(readExport(JSON.stringify({ ...doc, states: "all" }))).not.toHaveProperty("notes");
    expect(readExport(JSON.stringify({ ...doc, states: [5] }))).not.toHaveProperty("notes");
  });

  it("bring nothing but what a state says", async () => {
    const { store } = await historyOf();
    await store.setGameState(1, "playing", ACCOUNT, T0);
    const doc = JSON.parse(textOf(store));
    const stuffed = { ...doc.states[0], kind: "game-note", text: "x", more: "y".repeat(9000) };
    const file = readExport(JSON.stringify({ ...doc, states: [stuffed] }));
    expect(file?.notes).toEqual([{ kind: "state", ...doc.states[0], at: T0 }]);
  });

  it("stay out, all of them, when they would pass the room they have", async () => {
    const [here, there] = [await historyOf(HERE, { quotaBytes: 1200 }), await historyOf(THERE)];
    await here.store.setGameState(1, "playing", ACCOUNT, T0);
    for (const appId of [2, 3, 4]) await there.store.setGameState(appId, "wanted", ACCOUNT, T0);
    expect(await here.store.merge(fileOf(there.store), T0)).toEqual(NONE);
    expect(states(here.store)).toEqual([[1, "playing"]]);
  });
});
