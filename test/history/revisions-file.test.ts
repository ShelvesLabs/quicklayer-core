import { describe, expect, it } from "vitest";
import { exportCsv, readSessionsCsv } from "../../src/history/csv-export";
import { exportHistory } from "../../src/history/export";
import { type ExportFile, readExport } from "../../src/history/import";
import type { SessionChange } from "../../src/history/revisions";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE, SECOND } from "../../src/shared/time";
import { rng, SEEDS, T0 } from "../helpers";
import { ACCOUNT, changeAtRandom, cutAfter, HERE, holding, month, played, THERE } from "./changes";

const START = T0 - 2 * DAY;
const one = played("1@5", START);
const two = played("1@6", START + 2 * HOUR);

async function historyOf(sessions: readonly Session[] = [], device = HERE) {
  const kv = memoryKeyValue(holding(sessions, { meta: { ...holding([]).meta, device } }));
  return { kv, store: await HistoryStore.open(kv) };
}

const textOf = (store: HistoryStore, now = T0) =>
  exportHistory({ view: store.view(now), now, tzOffsetMin: 0 });
const fileOf = (store: HistoryStore, now = T0) => readExport(textOf(store, now)) as ExportFile;

const revised = async (store: HistoryStore, change: SessionChange, now = T0) => {
  const outcome = await store.revise(change, now);
  return outcome.ok ? outcome.revision : outcome.reason;
};

/** What a history says, whichever device tells it. */
const saying = (store: HistoryStore, now = T0) => {
  const { sessions, daily, device, revised: did } = store.view(now);
  const full = (s: Session) => ({
    ...s,
    id: s.device ? s.id : `${device}/${s.id}`,
    device: s.device ?? device,
    firstSeq: 0,
    lastSeq: 0,
    originSeq: 0,
  });
  const byId = (a: Session, b: Session) => a.start - b.start || a.id.localeCompare(b.id);
  return {
    sessions: sessions.map(full).sort(byId),
    excluded: (did?.excluded ?? []).map(full).sort(byId),
    daily,
    revisions: did?.revisions ?? [],
  };
};

const NONE = { sessions: 0, daily: 0, malformed: 0 };

describe("revisions in the history file", () => {
  it("are left out while there are none", async () => {
    const { store } = await historyOf([one]);
    expect(Object.keys(JSON.parse(textOf(store)))).not.toContain("revisions");
    expect(Object.keys(fileOf(store))).toEqual(["sessions", "daily", "malformed"]);
  });

  it("go beside the sessions as observed, in UTC and seconds", async () => {
    const { store } = await historyOf([one, two]);
    const start = START + 5 * MINUTE;
    await revised(store, { kind: "times", session: one.id, start, activeMs: 30 * MINUTE });
    await revised(store, { kind: "split", session: two.id, cut: two.start + 30 * MINUTE });
    const doc = JSON.parse(textOf(store));
    expect(doc.entries.map((e: { id: string }) => e.id)).toEqual([`${HERE}/1@5`, `${HERE}/1@6`]);
    expect(doc.entries[0]).toMatchObject({ activeSeconds: 3000, source: "observed" });
    expect(doc.revisions).toEqual([
      {
        id: `${HERE}/r900`,
        at: "2026-10-15T12:00:00.000Z",
        kind: "times",
        session: `${HERE}/1@5`,
        start: new Date(start).toISOString(),
        end: new Date(one.end).toISOString(),
        activeSeconds: 1800,
      },
      {
        id: `${HERE}/r901`,
        at: "2026-10-15T12:00:00.000Z",
        kind: "split",
        session: `${HERE}/1@6`,
        cut: new Date(two.start + 30 * MINUTE).toISOString(),
      },
    ]);
  });

  it("are skipped and counted when they do not check", async () => {
    const { store } = await historyOf([one]);
    await revised(store, { kind: "exclude", sessions: [one.id] });
    const doc = JSON.parse(textOf(store));
    const [good] = doc.revisions;
    const wrong = [null, { ...good, at: 5 }, { ...good, at: "2026-10-15" }, { ...good, kind: "x" }];
    const file = readExport(JSON.stringify({ ...doc, revisions: [good, ...wrong], retired: 4 }));
    expect(file).toMatchObject({ malformed: 4, revisions: [{ kind: "exclude" }] });
    expect(file?.retired).toEqual(new Set());
    const odd = readExport(JSON.stringify({ ...doc, revisions: "x" }));
    expect(odd).toMatchObject({ malformed: 0, revisions: [] });
  });

  it.each(SEEDS.slice(0, 20))("seed %i: another device reads the same history", async (seed) => {
    const here = await historyOf(month(seed).map((s) => ({ ...s, activeMs: whole(s.activeMs) })));
    await changeAtRandom(here.store, seed, 30);
    const there = await historyOf([], THERE);
    const file = fileOf(here.store);
    await there.store.merge(file, T0);
    expect(saying(there.store)).toEqual(saying(here.store));
    const before = JSON.stringify(there.kv.dump());
    expect(await there.store.merge(file, T0)).toEqual(NONE);
    expect(JSON.stringify(there.kv.dump())).toBe(before);
    expect(await here.store.merge(fileOf(there.store), T0)).toEqual(NONE);
    const back = await historyOf(undefined);
    await back.store.merge(fileOf(there.store), T0);
    expect(saying(back.store)).toEqual(saying(here.store));
  });

  it("bring everything back after a purge, with what can still be taken back", async () => {
    const { store } = await historyOf([one, two]);
    const out = await revised(store, { kind: "exclude", sessions: [one.id] });
    const [file, before] = [fileOf(store), saying(store)];
    await store.purge();
    expect(await store.merge(file, T0)).toEqual({ ...NONE, sessions: 2, revised: 1 });
    expect(saying(store)).toEqual(before);
    expect(await revised(store, { kind: "undo", revision: out })).toBe(`${HERE}/r901`);
    expect(store.view(T0).sessions).toHaveLength(2);
  });
});

const whole = (ms: number) => Math.round(ms / SECOND) * SECOND;

describe("a file about sessions the history has", () => {
  it("brings the later time set, and only the later", async () => {
    const [here, there] = [await historyOf([one]), await historyOf([], THERE)];
    const plain = fileOf(here.store);
    await there.store.merge(plain, T0);
    await here.store.correct(one.id, 5 * MINUTE, T0);
    const first = fileOf(here.store);
    await here.store.correct(one.id, 9 * MINUTE, T0 + 1);
    const second = fileOf(here.store);
    expect(there.store.previewFile(second, T0)).toMatchObject({ revised: 1 });
    expect(await there.store.merge(second, T0)).toEqual({ ...NONE, revised: 1 });
    expect(there.store.previewFile(first, T0)).not.toHaveProperty("revised");
    for (const older of [plain, first, second])
      expect(await there.store.merge(older, T0)).toEqual(NONE);
    expect(there.store.view(T0).sessions[0].activeMs).toBe(9 * MINUTE);
    const undated = second.sessions.map(({ correctedAt: _none, ...s }) => ({
      ...s,
      correctedMs: MINUTE,
    }));
    expect(await there.store.merge({ ...second, sessions: undated }, T0)).toEqual(NONE);
    expect((await HistoryStore.open(there.kv)).view(T0).sessions[0].activeMs).toBe(9 * MINUTE);
  });

  it("joins what two devices did apart, the same on both", async () => {
    for (const seed of SEEDS.slice(0, 12)) {
      const sessions = month(seed).map((s) => ({ ...s, activeMs: whole(s.activeMs) }));
      const [here, there] = [await historyOf(sessions), await historyOf([], THERE)];
      await there.store.merge(fileOf(here.store), T0);
      await changeAtRandom(here.store, seed, 15);
      await changeAtRandom(there.store, seed + 500, 15);
      const files = [fileOf(here.store), fileOf(there.store)];
      await here.store.merge(files[1], T0);
      await there.store.merge(files[0], T0);
      expect(saying(there.store)).toEqual(saying(here.store));
    }
  });

  it("tells the sessions it deletes here apart from the changes it brings", async () => {
    const many = month(3);
    const [here, there] = [await historyOf(many), await historyOf([], THERE)];
    await there.store.merge(fileOf(here.store), T0);
    const [kept, ...gone] = many;
    await revised(here.store, { kind: "move", sessions: [kept.id], appId: 8 });
    await here.store.removeForGood(
      gone.map((s) => s.id),
      T0,
    );
    const file = fileOf(here.store);
    const counts = { revised: 1, removed: gone.length };
    expect(there.store.previewFile(file, T0)).toMatchObject(counts);
    expect(await there.store.merge(file, T0)).toEqual({ ...NONE, ...counts });
    expect(there.store.view(T0).sessions).toMatchObject([{ id: `${HERE}/${kept.id}`, appId: 8 }]);
    expect(there.store.previewFile(file, T0)).not.toHaveProperty("removed");
  });

  it("takes out a session deleted or folded elsewhere, once", async () => {
    const later = T0 + 10 * DAY;
    const [here, there] = [await historyOf([one, two]), await historyOf([], THERE)];
    await there.store.merge(fileOf(here.store), T0);
    here.store.setPolicy({ retentionDays: 7 });
    await revised(here.store, { kind: "move", sessions: [one.id], appId: 8 });
    await here.store.removeForGood([two.id], T0);
    await here.store.compact(later);
    const file = fileOf(here.store, later);
    expect(file).toMatchObject({ sessions: [], daily: [{ appId: 8 }], revisions: [] });
    expect(there.store.previewFile(file, later)).toMatchObject({ removed: 2, days: { added: 1 } });
    expect(await there.store.merge(file, later)).toEqual({ ...NONE, daily: 1, removed: 2 });
    expect(there.store.view(later)).toMatchObject({
      sessions: [],
      daily: [{ appId: 8, device: HERE, sessions: 1, activeMs: one.activeMs }],
    });
    expect(await there.store.merge(file, later)).toEqual(NONE);
  });

  it("does not bring back what was folded otherwise or deleted here", async () => {
    const { kv, store } = await historyOf([one, two]);
    const old = fileOf(store);
    await revised(store, { kind: "exclude", sessions: [one.id] });
    const start = two.start - 30 * MINUTE;
    await revised(store, {
      kind: "times",
      session: two.id,
      start,
      end: two.start,
      activeMs: MINUTE,
    });
    const mid = fileOf(store);
    const later = T0 + 40 * DAY;
    await store.compact(later);
    const before = JSON.stringify(kv.dump());
    for (const file of [old, mid]) expect(await store.merge(file, later)).toEqual(NONE);
    expect(JSON.stringify(kv.dump())).toBe(before);
    expect(store.view(later).daily).toMatchObject([{ sessions: 1, activeMs: MINUTE }]);
  });

  it("leaves a session the user changed here, whatever became of it elsewhere", async () => {
    const [here, there] = [await historyOf([one]), await historyOf([], THERE)];
    await there.store.merge(fileOf(here.store), T0);
    await there.store.revise({ kind: "exclude", sessions: [`${HERE}/${one.id}`] }, T0);
    await here.store.removeForGood([one.id], T0);
    expect(await there.store.merge(fileOf(here.store), T0)).toEqual(NONE);
    expect(there.store.view(T0).revised?.excluded).toHaveLength(1);
  });

  it("is brought whole or not at all wherever the write is cut", async () => {
    const { store: here } = await historyOf([one, two]);
    await revised(here, { kind: "exclude", sessions: [one.id] });
    await here.removeForGood([two.id], T0);
    const file = fileOf(here);
    const done = await historyOf([], THERE);
    await done.store.merge(file, T0);
    const either = [[], done.store.view(T0).revised?.excluded];
    for (let writes = 0; writes < 24; writes++) {
      const { kv } = await historyOf([], THERE);
      const store = await HistoryStore.open(cutAfter(kv, writes));
      await store.merge(file, T0).catch(() => null);
      const again = await HistoryStore.open(kv);
      expect(again.status).toBe("ok");
      expect(either).toContainEqual(again.view(T0).revised?.excluded ?? []);
    }
  });
});

describe("play that a revision hides from its id", () => {
  it("stays in doubt when a table brings the pieces of a session here whole", async () => {
    const [here, there] = [await historyOf([one]), await historyOf([], THERE)];
    await there.store.merge(fileOf(here.store), T0);
    await revised(here.store, { kind: "split", session: one.id, cut: START + 20 * MINUTE });
    const view = here.store.view(T0);
    const csv = readSessionsCsv(exportCsv({ view, now: T0, tzOffsetMin: 0 }, "sessions"));
    expect(await there.store.merge(csv as ExportFile, T0)).toEqual({ ...NONE, doubtful: 2 });
    const empty = await historyOf([], THERE);
    expect(await empty.store.merge(csv as ExportFile, T0)).toEqual({ ...NONE, sessions: 2 });
    expect(await empty.store.merge(fileOf(here.store), T0)).toMatchObject({ revised: 1 });
    expect(empty.store.view(T0).sessions).toHaveLength(2);
  });

  it("stays in doubt when another source has a session taken out here", async () => {
    const { store } = await historyOf([one]);
    await revised(store, { kind: "exclude", sessions: [one.id] });
    const same = { id: "x", appId: 1, account: ACCOUNT, start: one.start, end: one.end };
    const plan = {
      origin: "notebook",
      sessions: [{ ...same, activeMs: one.activeMs }],
      days: [],
      totals: [],
      leftOut: [],
    };
    expect(await store.mergePlan(plan, T0)).toEqual({ ...NONE, doubtful: 1 });
    const { store: other } = await historyOf();
    await other.mergePlan(plan, T0);
    const [{ id }] = other.view(T0).sessions;
    await revised(other, { kind: "move", sessions: [id], appId: 9 });
    expect(await other.mergePlan(plan, T0)).toEqual(NONE);
    await other.removeForGood([id], T0);
    expect(await other.mergePlan(plan, T0)).toEqual(NONE);
  });
});

describe("files in any order", () => {
  it.each(SEEDS)("seed %i: end in the same history", async (seed) => {
    const sessions = month(seed).map((s) => ({ ...s, activeMs: whole(s.activeMs) }));
    const { store } = await historyOf(sessions);
    const files = [fileOf(store)];
    for (const time of [1, 2, 3]) {
      await changeAtRandom(store, seed * time, 8, T0 + time);
      files.push(fileOf(store));
    }
    const next = rng(seed);
    const order = files.map((file) => [next(), file] as const).sort(([a], [b]) => a - b);
    const there = await historyOf([], THERE);
    for (const [, file] of order) await there.store.merge(file, T0 + 3);
    expect(saying(there.store)).toEqual(saying(store));
  });
});
