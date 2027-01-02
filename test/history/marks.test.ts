import { describe, expect, it } from "vitest";
import { exportHistory } from "../../src/history/export";
import { markOf, sessionMark } from "../../src/history/ids";
import { type ExportFile, readExport } from "../../src/history/import";
import type { ImportPlan } from "../../src/history/plan";
import type { SessionChange } from "../../src/history/revisions";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { CaptureSignal, RawEvent } from "../../src/sessions/events";
import { buildSessions, type Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE, SECOND } from "../../src/shared/time";
import { rng, SEEDS, T0 } from "../helpers";
import { asEarlierBuild } from "./builds";
import { changeAtRandom, HERE, holding, month, played, THERE } from "./changes";

const GAME = 987_654;
const START = T0 - 2 * DAY + 7 * MINUTE + 13 * SECOND;
const secret = played(`${GAME}@41`, START, {
  name: "Tide Garden",
  end: START + 47 * MINUTE,
  activeMs: 43 * MINUTE + 21 * SECOND,
});
const other = played("3@42", T0 - DAY);
const another = played("3@43", T0 - 12 * HOUR);

/** A session another program gave, of the same game: its id tells the game and the hour. */
const fromNotebook: ImportPlan = {
  origin: "notebook",
  sessions: [
    {
      appId: GAME,
      name: "Tide Garden",
      start: START - DAY,
      end: START - DAY + HOUR,
      activeMs: HOUR,
    },
  ],
  days: [],
  totals: [],
  leftOut: [],
};

/** Every way the game, its name, its sessions' ids and their hours could be written. */
const TRACES = [
  String(GAME),
  "Tide Garden",
  ...[START, START + 47 * MINUTE, START - DAY, START - DAY + HOUR].flatMap((at) => [
    String(at),
    new Date(at).toISOString(),
  ]),
];

const tracesIn = (text: string) => TRACES.filter((trace) => text.includes(trace));
const text = (value: unknown) => JSON.stringify(value);
const fileOf = (store: HistoryStore, now = T0) =>
  exportHistory({ view: store.view(now), now, tzOffsetMin: 0 });

async function historyOf(sessions: readonly Session[], more = {}) {
  const kv = memoryKeyValue(holding(sessions, more));
  return { kv, store: await HistoryStore.open(kv) };
}

describe("the mark of a session that is not to come back", () => {
  it("says the session's number on its device, and nothing of its game", () => {
    expect(markOf(`${HERE}/${GAME}@41`)).toBe(`${HERE}/@41`);
    expect(markOf(`${THERE}/r12.2~${HERE}`)).toBe(`${THERE}/r12.2~${HERE}`);
    const told = markOf(`${THERE}/none/${GAME}/${START}/${HOUR}`);
    expect(told).toMatch(new RegExp(`^${THERE}/#[0-9a-f]{16}$`));
    expect(markOf(`${THERE}/none/${GAME}/${START + 1}/${HOUR}`)).not.toBe(told);
    for (const id of [`${HERE}/${GAME}@41`, `${THERE}/id:${GAME}`, told])
      expect(markOf(markOf(id))).toBe(markOf(id));
  });

  it("is all that stays of a game deleted for good, here and in the file", async () => {
    const { kv, store } = await historyOf([secret, other, another]);
    await store.mergePlan(fromNotebook, T0);
    await store.correct(secret.id, 40 * MINUTE, T0);
    const brought = store.view(T0).sessions.find((s) => s.origin === "notebook");
    const both = [secret.id, brought?.id ?? ""];
    const changes: SessionChange[] = [
      { kind: "move", sessions: [...both, another.id], appId: 8 },
      { kind: "exclude", sessions: [secret.id, other.id] },
    ];
    for (const change of changes)
      expect(await store.revise(change, T0)).toMatchObject({ ok: true });
    expect(tracesIn(text(kv.dump()))).toHaveLength(6);
    expect(await store.removeForGood(both, T0)).toBe(true);
    expect(tracesIn(text(kv.dump()))).toEqual([]);
    expect(tracesIn(fileOf(store))).toEqual([]);
    const { sessions, revised } = (await HistoryStore.open(kv)).view(T0);
    expect(sessions).toMatchObject([{ id: another.id, appId: 8 }]);
    expect(revised).toMatchObject({ excluded: [{ id: other.id, appId: 3 }] });
    expect(revised?.revisions.map((r) => "sessions" in r && r.sessions)).toEqual([
      [`${HERE}/${another.id}`],
      [`${HERE}/${other.id}`],
    ]);
  });

  it.each([31, 400, 800])("is all that stays %i days after an excluded one folds", async (days) => {
    const { kv, store } = await historyOf([secret, other]);
    await store.revise({ kind: "exclude", sessions: [secret.id] }, T0);
    await store.compact(T0 + days * DAY);
    expect(tracesIn(text(kv.dump()))).toEqual([]);
    expect(tracesIn(fileOf(store, T0 + days * DAY))).toEqual([]);
    expect(kv.dump().revisions).toMatchObject({ list: [], retired: { [HERE]: ["@41"] } });
  });

  it("keeps the session from coming back by a file, under its own id or the mark's", async () => {
    const { store } = await historyOf([secret, other]);
    const before = readExport(fileOf(store));
    await store.removeForGood([secret.id], T0);
    const after = readExport(fileOf(store));
    expect(after?.retired).toEqual(new Set([`${HERE}/@41`]));
    expect(before && (await store.merge(before, T0))).toMatchObject({ sessions: 0 });
    expect(store.view(T0).sessions).toEqual([other]);
    const there = await historyOf([], { meta: { ...holding([]).meta, device: THERE } });
    await there.store.merge(before ?? { sessions: [], daily: [], malformed: 0 }, T0);
    expect(there.store.view(T0).sessions).toHaveLength(2);
    expect(after && (await there.store.merge(after, T0))).toMatchObject({ removed: 1 });
    expect(there.store.view(T0).sessions).toMatchObject([{ id: `${HERE}/${other.id}` }]);
    expect(tracesIn(text(there.kv.dump()))).toEqual([]);
  });

  it("is named by no event of the log, with another game still open", async () => {
    const { kv, store } = await historyOf([]);
    await store.startRun();
    await store.append({ kind: "app.start", appId: GAME, name: "Tide Garden" }, T0 - 2 * HOUR, 0);
    await store.append({ kind: "app.stop", appId: GAME }, T0 - HOUR, HOUR);
    await store.append({ kind: "app.start", appId: 6 }, T0 - HOUR, HOUR);
    const [{ id }] = store.view(T0).sessions;
    expect(await store.removeForGood([id], T0)).toBe(true);
    expect(tracesIn(text(kv.dump()))).toEqual([]);
    await store.compact(T0 + 6 * HOUR);
    expect(tracesIn(text(kv.dump()))).toEqual([]);
    expect(store.view(T0 + 6 * HOUR)).toMatchObject({ sessions: [], open: [{ appId: 6 }] });
  });

  it("does not stand for a later session an earlier build gave the number again", async () => {
    const { kv, store } = await historyOf([secret, other]);
    await store.removeForGood([secret.id], T0);
    const again = played("7@41", T0 + DAY);
    const earlier = memoryKeyValue({ ...kv.dump(), sessions: [other, again] });
    const back = await HistoryStore.open(earlier);
    expect(back.view(T0 + 2 * DAY).sessions).toEqual([other, again]);
    await back.compact(T0 + 2 * DAY);
    expect(earlier.dump()).toMatchObject({ sessions: [other, again], revisions: { retired: {} } });
    await back.removeForGood([other.id], T0 + 3 * DAY);
    expect((await HistoryStore.open(earlier)).view(T0 + 3 * DAY).sessions).toEqual([again]);
  });

  const idsOf = (sessions: readonly Session[]) => sessions.map((s) => s.id);

  it.each(SEEDS.slice(0, 20))("seed %i: takes the ones asked and no other play", async (seed) => {
    const { kv, store } = await historyOf(month(seed));
    await changeAtRandom(store, seed, 25);
    const next = rng(seed);
    const before = store.view(T0);
    const shown = [...before.sessions, ...(before.revised?.excluded ?? [])];
    const asked = shown.filter(() => next() < 0.3).filter((s) => store.canRemove([s.id], T0));
    for (const s of asked) expect(await store.removeForGood([s.id], T0)).toBe(true);
    const gone = new Set(idsOf(asked));
    const after = (await HistoryStore.open(kv)).view(T0);
    const stays = (sessions: readonly Session[]) => sessions.filter((s) => !gone.has(s.id));
    expect(after.sessions).toEqual(stays(before.sessions));
    expect(after.revised?.excluded ?? []).toEqual(stays(before.revised?.excluded ?? []));
    expect(after.daily).toEqual(before.daily);
    const left = text(kv.dump()) + fileOf(store);
    const observed = asked.flatMap((s) =>
      /^\d+@\d+$/.test(s.id) ? [`"${s.id}"`, `/${s.id}"`] : [],
    );
    expect(observed.filter((id) => left.includes(id))).toEqual([]);
    await store.compact(T0 + 40 * DAY);
    const earlier = await HistoryStore.open(asEarlierBuild(memoryKeyValue(kv.dump())));
    expect(idsOf(earlier.view(T0 + 40 * DAY).sessions).filter((id) => gone.has(id))).toEqual([]);
  });
});

it("keeps the short parts of a play that long sleeps split, compacted at any hour", async () => {
  const { kv, store } = await historyOf([]);
  await store.startRun();
  const signals: [CaptureSignal, number, number][] = [
    [{ kind: "app.start", appId: 111 }, 0, 0],
    [{ kind: "suspend" }, 4, 4],
    [{ kind: "resume" }, 484, 4],
    [{ kind: "suspend" }, 488, 8],
    [{ kind: "resume" }, 968, 8],
    [{ kind: "app.stop", appId: 111 }, 972, 12],
  ];
  for (const [signal, at, mono] of signals) {
    await store.append(signal, T0 + at * MINUTE, mono * MINUTE);
    await store.compact(T0 + at * MINUTE);
  }
  await store.compact(T0 + 2 * DAY);
  const { sessions } = (await HistoryStore.open(kv)).view(T0 + 2 * DAY);
  expect(sessions.map((s) => s.activeMs / MINUTE)).toEqual([4, 4, 4]);
});

describe("two games that a long sleep split", () => {
  const FIRST = 111;
  const SECOND = 222;
  const start = T0 - 20 * HOUR;

  /** Both games open through a sleep, then an hour of the first and two of the second. */
  async function woken() {
    const { kv, store } = await historyOf([]);
    await store.startRun();
    const signals: [CaptureSignal, number, number][] = [
      [{ kind: "app.start", appId: FIRST }, 0, 0],
      [{ kind: "app.start", appId: SECOND }, 0, 0],
      [{ kind: "suspend" }, 1, 1],
      [{ kind: "resume" }, 9, 1],
      [{ kind: "app.stop", appId: FIRST }, 10, 2],
      [{ kind: "app.stop", appId: SECOND }, 11, 3],
    ];
    for (const [signal, at, mono] of signals)
      await store.append(signal, start + at * HOUR, mono * HOUR);
    const parts = store.view(T0).sessions.filter((s) => s.resumed);
    return { kv, store, parts };
  }
  const plays = (sessions: readonly Session[]) =>
    sessions.map((s) => [s.appId, s.activeMs / HOUR]).sort(([a, b], [c, d]) => a - c || b - d);
  const LEFT = [
    [FIRST, 1],
    [SECOND, 1],
    [SECOND, 2],
  ];

  it("wake with one number, and marks that tell them apart without a game", async () => {
    const { parts } = await woken();
    const [one, two] = parts.map((s) => sessionMark(s, HERE));
    expect(new Set(parts.map((s) => s.firstSeq)).size).toBe(1);
    expect(one).not.toBe(two);
    for (const mark of [one, two]) expect(mark).toMatch(/\/@\d+\.\d+$/);
  });

  it("keep one when the other is deleted for good, now and after compacting", async () => {
    const { kv, store, parts } = await woken();
    expect(await store.removeForGood([parts[0].id], T0)).toBe(true);
    expect(plays(store.view(T0).sessions)).toEqual(LEFT);
    for (const days of [0, 1, 20]) await store.compact(T0 + days * DAY);
    expect(plays((await HistoryStore.open(kv)).view(T0 + 20 * DAY).sessions)).toEqual(LEFT);
  });

  it("go one alone on another device, and stay out of a file from before", async () => {
    const { store, parts } = await woken();
    const before = readExport(fileOf(store)) as ExportFile;
    await store.removeForGood([parts[0].id], T0);
    const after = readExport(fileOf(store)) as ExportFile;
    const there = await historyOf([], { meta: { ...holding([]).meta, device: THERE } });
    await there.store.merge(before, T0);
    expect(await there.store.merge(after, T0)).toMatchObject({ removed: 1 });
    for (const each of [store, there.store]) {
      await each.merge(before, T0);
      expect(plays(each.view(T0).sessions)).toEqual(LEFT);
    }
  });

  /** A file as a version that says nothing of a session's play writes it. */
  function untold(file: string): ExportFile {
    const doc = JSON.parse(file) as { entries: { play?: number }[] };
    for (const entry of doc.entries) delete entry.play;
    return readExport(JSON.stringify(doc)) as ExportFile;
  }

  it("stay out of an earlier version's file when the other is here to tell", async () => {
    const { store, parts } = await woken();
    const before = untold(fileOf(store));
    await store.removeForGood([parts[0].id], T0);
    await store.merge(before, T0);
    expect(plays(store.view(T0).sessions)).toEqual(LEFT);
  });

  it("both come in from an earlier version's file when either could be the one", async () => {
    const { store, parts } = await woken();
    const [before, whole] = [untold(fileOf(store)), store.view(T0)];
    await store.removeForGood([parts[0].id], T0);
    const file = readExport(fileOf(store)) as ExportFile;
    const there = await historyOf([], { meta: { ...holding([]).meta, device: THERE } });
    await there.store.merge({ ...file, sessions: [] }, T0);
    await there.store.merge(before, T0);
    expect(plays(there.store.view(T0).sessions)).toEqual(plays(whole.sessions));
  });

  it("keep one restored from an earlier version's file when the other is deleted", async () => {
    const { store } = await woken();
    const before = untold(fileOf(store));
    for (const device of [HERE, THERE]) {
      const { kv, store: back } = await historyOf([], { meta: { ...holding([]).meta, device } });
      await back.merge(before, T0);
      const [one, two] = back.view(T0).sessions.filter((s) => s.resumed);
      expect(await back.removeForGood([one.id], T0)).toBe(true);
      expect(plays(back.view(T0).sessions)).toEqual(LEFT);
      await back.compact(T0 + DAY);
      await back.merge(before, T0 + DAY);
      expect(plays((await HistoryStore.open(kv)).view(T0 + DAY).sessions)).toEqual(LEFT);
      expect(await back.removeForGood([two.id], T0 + DAY)).toBe(true);
      await back.merge(before, T0 + DAY);
      expect(back.view(T0 + DAY).sessions.filter((s) => s.resumed)).toEqual([]);
    }
  });

  it("stay gone when a version that keeps no play stored them again", async () => {
    const { kv, store } = await historyOf([]);
    await store.startRun();
    const idOf = (appId: number, resumed: boolean) =>
      store.view(T0).sessions.find((s) => s.appId === appId && s.resumed === resumed)?.id ?? "";
    const signals: [CaptureSignal, number, number][] = [
      [{ kind: "app.start", appId: FIRST }, -12, 0],
      [{ kind: "app.start", appId: SECOND }, -12, 0],
      [{ kind: "suspend" }, -11, 1],
      [{ kind: "resume" }, -3, 1],
      [{ kind: "app.stop", appId: FIRST }, -1, 3],
      [{ kind: "app.stop", appId: SECOND }, -1, 3],
    ];
    for (const [signal, at, mono] of signals)
      await store.append(signal, T0 + at * HOUR, mono * HOUR);
    // The first part gone, the start of its game stands later in the log.
    await store.removeForGood([idOf(FIRST, false)], T0);
    const { raw } = kv.dump() as { raw: (RawEvent & { play?: number })[] };
    expect(raw.some((e) => e.play !== undefined && e.play !== e.seq)).toBe(true);
    const unplayed = raw.map(({ play: _play, ...e }) => e as RawEvent);
    await store.removeForGood([idOf(FIRST, true)], T0);

    const { sessions } = buildSessions(unplayed, T0, {}, 1);
    expect(sessions.map((s) => s.appId)).toContain(FIRST);
    const kept = memoryKeyValue({ ...kv.dump(), raw: [], sessions });
    const back = (await HistoryStore.open(kept)).view(T0).sessions;
    expect(back.map((s) => s.appId)).toEqual([SECOND, SECOND]);
  });

  it("keep the change made to the one that stays", async () => {
    const { store, parts } = await woken();
    const [one, two] = parts;
    await store.revise({ kind: "exclude", sessions: [one.id, two.id] }, T0);
    expect(await store.removeForGood([one.id], T0)).toBe(true);
    await store.compact(T0 + DAY);
    const { sessions, revised } = store.view(T0 + DAY);
    expect(plays(sessions)).toEqual([
      [FIRST, 1],
      [SECOND, 1],
    ]);
    expect(revised?.excluded).toMatchObject([{ id: two.id, appId: SECOND }]);
    expect(JSON.stringify(revised?.revisions)).not.toContain(`/${one.id}`);
  });
});
