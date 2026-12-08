import { describe, expect, it } from "vitest";
import { exportHistory } from "../../src/history/export";
import { readExport, type ExportFile } from "../../src/history/import";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { T0 } from "../helpers";

const DEVICE = "d".repeat(32);
const ACCOUNT = "a".repeat(32);
const OTHER = "b".repeat(32);

/** Two folded days under two accounts, then an observed, a corrected and a snapshot session, and
 *  one still running. */
async function history() {
  const kv = memoryKeyValue();
  const store = await HistoryStore.open(kv, {
    policy: { retentionDays: 7 },
    newDeviceId: () => DEVICE,
  });
  await store.startRun();
  const at = (ms: number) => [ms, ms] as const;
  await store.append({ kind: "account", id: ACCOUNT }, ...at(T0 - 10 * DAY - 1));
  for (const [start, account] of [
    [T0 - 10 * DAY, ACCOUNT],
    [T0 - 10 * DAY + 2 * HOUR, OTHER],
  ] as const) {
    await store.append({ kind: "account", id: account }, ...at(start - 1));
    await store.append(
      { kind: "app.start", appId: 910001, name: "Starfall Tactics" },
      ...at(start),
    );
    await store.append({ kind: "idle", state: "active" }, ...at(start + 1));
    await store.append({ kind: "app.stop", appId: 910001 }, ...at(start + HOUR));
  }
  await store.compact(T0 - 9 * DAY);
  await store.startRun();
  await store.append(
    { kind: "app.start", appId: 910002, name: "Moss Valley" },
    ...at(T0 - 3 * HOUR),
  );
  await store.append({ kind: "idle", state: "active" }, ...at(T0 - 3 * HOUR + 1));
  await store.append({ kind: "app.stop", appId: 910002 }, ...at(T0 - 3 * HOUR + 40 * MINUTE + 400));
  await store.append(
    { kind: "app.start", appId: 4241608999, snapshot: true },
    ...at(T0 - 2 * HOUR),
  );
  await store.append({ kind: "app.stop", appId: 4241608999 }, ...at(T0 - HOUR));
  await store.append({ kind: "app.start", appId: 910003 }, ...at(T0 - 10 * MINUTE));
  const moss = store.view(T0).sessions.find((s) => s.appId === 910002);
  await store.correct(moss?.id ?? "", 30 * MINUTE, T0);
  return { kv, store };
}

const parse = (text: string) => JSON.parse(text);

describe("history export", () => {
  it("describes the file: format, unit, time zone and device", async () => {
    const { store } = await history();
    const doc = parse(
      exportHistory({
        view: store.view(T0),
        now: T0,
        tzOffsetMin: 180,
        timeZone: "America/Sao_Paulo",
      }),
    );
    expect(doc).toMatchObject({
      format: "quicklayer-history",
      version: 1,
      exportedAt: "2026-10-15T12:00:00.000Z",
      timeZone: "America/Sao_Paulo",
      utcOffsetMinutes: -180,
      durationUnit: "seconds",
      device: DEVICE,
    });
  });

  it("writes every closed session and folded day, leaving the open session out", async () => {
    const { store } = await history();
    const { entries } = parse(exportHistory({ view: store.view(T0), now: T0, tzOffsetMin: 0 }));
    expect(entries.map((e: { kind: string; appId: number }) => [e.kind, e.appId])).toEqual([
      ["daily", 910001],
      ["daily", 910001],
      ["session", 910002],
      ["session", 4241608999],
    ]);
    const [daily, , moss, shortcut] = entries;
    expect(daily).toEqual({
      id: `${DEVICE}/910001/${Math.floor((T0 - 10 * DAY) / DAY)}/${ACCOUNT}`,
      kind: "daily",
      appId: 910001,
      name: "Starfall Tactics",
      day: "2026-10-05",
      start: "2026-10-05T12:00:00.000Z",
      end: "2026-10-05T13:00:00.000Z",
      account: ACCOUNT,
      sessions: 1,
      activeSeconds: 3600,
      corrected: 0,
      source: "observed",
    });
    expect(moss).toMatchObject({
      id: `${DEVICE}/910002@${moss.id.split("@")[1]}`,
      start: "2026-10-15T09:00:00.000Z",
      activeSeconds: 1800,
      observedSeconds: 2400,
      source: "manual",
      account: null,
      marks: [],
    });
    expect(shortcut).toMatchObject({ source: "observed", marks: ["start-uncertain"] });
  });

  it("tells the same game and day apart per account", async () => {
    const { store } = await history();
    const { entries } = parse(exportHistory({ view: store.view(T0), now: T0, tzOffsetMin: 0 }));
    const days = entries.filter((e: { kind: string }) => e.kind === "daily");
    expect(new Set(days.map((e: { id: string }) => e.id)).size).toBe(2);
    expect(days.map((e: { account: string }) => e.account)).toEqual([ACCOUNT, OTHER]);
  });

  it("gives the same text twice and the same ids after a reopen", async () => {
    const { kv, store } = await history();
    const first = exportHistory({ view: store.view(T0), now: T0, tzOffsetMin: 0 });
    expect(exportHistory({ view: store.view(T0), now: T0, tzOffsetMin: 0 })).toBe(first);
    await store.flush();
    const reopened = await HistoryStore.open(kv, { policy: { retentionDays: 7 } });
    const ids = (text: string) => parse(text).entries.map((e: { id: string }) => e.id);
    expect(ids(exportHistory({ view: reopened.view(T0), now: T0, tzOffsetMin: 0 }))).toEqual(
      ids(first),
    );
  });

  it("writes instants in UTC and durations in whole seconds", async () => {
    const { store } = await history();
    const { entries } = parse(exportHistory({ view: store.view(T0), now: T0, tzOffsetMin: 0 }));
    for (const e of entries) {
      expect(e.start).toMatch(/Z$/);
      expect(Number.isInteger(e.activeSeconds)).toBe(true);
    }
  });
});

const HERE = "e".repeat(32);

const fileAt = (store: HistoryStore, now = T0) =>
  exportHistory({ view: store.view(now), now, tzOffsetMin: 0 });

const read = (text: string) => readExport(text) as ExportFile;

const emptyStore = (kv = memoryKeyValue()) =>
  HistoryStore.open(kv, { policy: { retentionDays: 7 }, newDeviceId: () => HERE });

const totals = (store: HistoryStore, now = T0) => {
  const view = store.view(now);
  return {
    sessions: view.sessions.length + view.daily.reduce((n, d) => n + d.sessions, 0),
    activeMs:
      view.sessions.reduce((n, s) => n + s.activeMs, 0) +
      view.daily.reduce((n, d) => n + d.activeMs, 0),
  };
};

describe("history import", () => {
  it("reads only its own format", () => {
    const doc = {
      format: "quicklayer-history",
      version: 1,
      durationUnit: "seconds",
      device: DEVICE,
    };
    expect(readExport("not json")).toBeNull();
    expect(readExport(JSON.stringify(doc))).toBeNull();
    expect(readExport(JSON.stringify({ ...doc, entries: [], version: 2 }))).toBeNull();
    expect(readExport(JSON.stringify({ ...doc, entries: [], format: "other-history" }))).toBeNull();
    expect(readExport(JSON.stringify({ ...doc, entries: [] }))).toEqual({
      sessions: [],
      daily: [],
      malformed: 0,
    });
  });

  it("skips a malformed entry and reads the rest", async () => {
    const { store } = await history();
    const doc = parse(fileAt(store));
    doc.entries[0].id = `${DEVICE}/910001/1/none`;
    doc.entries[2].end = "2026-10-15T08:00:00.000Z";
    doc.entries.push({ kind: "note" });
    const file = read(JSON.stringify(doc));
    expect(file.malformed).toBe(3);
    expect(file.daily).toHaveLength(1);
    expect(file.sessions.map((s) => s.session.appId)).toEqual([4241608999]);
  });

  it("brings another device's history in with its sources, accounts and marks", async () => {
    const { store } = await history();
    const here = await emptyStore();
    expect(await here.merge(read(fileAt(store)), T0)).toEqual({
      sessions: 2,
      daily: 2,
      malformed: 0,
    });
    const view = here.view(T0);
    expect(totals(here)).toEqual({ sessions: 4, activeMs: 2 * HOUR + 30 * MINUTE + HOUR });
    expect(view.daily.map((d) => [d.device, d.account])).toEqual([
      [DEVICE, ACCOUNT],
      [DEVICE, OTHER],
    ]);
    const [moss, shortcut] = view.sessions;
    expect(moss).toMatchObject({
      device: DEVICE,
      name: "Moss Valley",
      activeMs: 30 * MINUTE,
      corrected: { observedMs: 40 * MINUTE },
    });
    expect(shortcut.flags).toEqual({ startUncertain: true });
    // Exported again from here, the entries are the ones that came in.
    expect(fileAt(here).split(HERE).join(DEVICE)).toBe(fileAt(store));
  });

  it("adds nothing the second time, folded or not, here or back where it came from", async () => {
    const { store } = await history();
    const file = read(fileAt(store));
    const here = await emptyStore();
    await here.merge(file, T0);
    const nothing = { sessions: 0, daily: 0, malformed: 0 };
    expect(await here.merge(file, T0)).toEqual(nothing);
    // Twenty days on, the two sessions are past the retention and live in their days' totals.
    const later = T0 + 20 * DAY;
    await here.compact(later);
    expect(here.view(later).sessions).toHaveLength(0);
    expect(await here.merge(file, later)).toEqual(nothing);
    expect(totals(here, later)).toEqual(totals(here, T0));
    expect(await store.merge(read(fileAt(here)), T0)).toEqual(nothing);
  });

  it("takes only what is new from a later file", async () => {
    const { store } = await history();
    const here = await emptyStore();
    await here.merge(read(fileAt(store)), T0);
    await store.append({ kind: "app.stop", appId: 910003 }, T0 + HOUR, T0 + HOUR);
    expect(await here.merge(read(fileAt(store, T0 + HOUR)), T0 + HOUR)).toEqual({
      sessions: 1,
      daily: 0,
      malformed: 0,
    });
    expect(here.view(T0 + HOUR).sessions.map((s) => s.appId)).toEqual([910002, 4241608999, 910003]);
  });

  it("keeps the day's total with more sessions", async () => {
    const { store } = await history();
    const doc = parse(fileAt(store));
    const here = await emptyStore();
    await here.merge(read(JSON.stringify(doc)), T0);
    Object.assign(doc.entries[0], { sessions: 3, activeSeconds: 9000 });
    expect(await here.merge(read(JSON.stringify(doc)), T0)).toMatchObject({
      sessions: 0,
      daily: 1,
    });
    expect(here.view(T0).daily[0]).toMatchObject({ sessions: 3, activeMs: 9000 * 1000 });
    Object.assign(doc.entries[0], { sessions: 2 });
    expect(await here.merge(read(JSON.stringify(doc)), T0)).toMatchObject({ daily: 0 });
  });

  it("restores this device's own file once after a delete", async () => {
    const { store } = await history();
    const before = totals(store);
    const file = read(fileAt(store));
    expect(await store.merge(file, T0)).toMatchObject({ sessions: 0, daily: 0 });
    await store.append({ kind: "app.stop", appId: 910003 }, T0, T0);
    await store.purge();
    expect(await store.merge(file, T0)).toMatchObject({ sessions: 2, daily: 2 });
    expect(await store.merge(file, T0)).toMatchObject({ sessions: 0, daily: 0 });
    expect(totals(store)).toEqual(before);
  });

  it("refuses on a read-only history and imports while paused", async () => {
    const { store } = await history();
    const file = read(fileAt(store));
    const newer = await HistoryStore.open(
      memoryKeyValue({ meta: { schema: 99, nextSeq: 1, run: 0, overflow: 0, device: HERE } }),
    );
    expect(await newer.merge(file, T0)).toBeNull();
    const paused = await emptyStore();
    await paused.setPaused(true);
    expect(await paused.merge(file, T0)).toMatchObject({ sessions: 2, daily: 2 });
  });
});
