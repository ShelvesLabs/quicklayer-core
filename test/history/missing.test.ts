import { describe, expect, it } from "vitest";
import { exportHistory } from "../../src/history/export";
import { type ExportFile, readExport } from "../../src/history/import";
import { type DailyAggregate, dailyKey } from "../../src/history/records";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR } from "../../src/shared/time";
import { T0 } from "../helpers";

const HERE = "e".repeat(32);

/** Noon of a day past the retention, and of one inside it. */
const OLD = T0 - 40 * DAY;
const RECENT = T0 - 5 * DAY;

/** The session an hour long that starts `hour` hours after the noon of `day`. */
const session = (day: number, hour: number): Session => ({
  id: `${HERE}/910001@${hour + 1}`,
  appId: 910001,
  device: HERE,
  start: day + hour * HOUR,
  end: day + (hour + 1) * HOUR,
  activeMs: HOUR,
  idleMs: 0,
  uncertainMs: 0,
  interruptions: 0,
  restarts: 0,
  resumed: false,
  endReason: "stop",
  flags: {},
  firstSeq: 0,
  lastSeq: 0,
  originSeq: 0,
});

const folded = (day: number, first: number, last: number, sessions: number): DailyAggregate => ({
  appId: 910001,
  day: Math.floor(day / DAY),
  device: HERE,
  start: day + first * HOUR,
  end: day + (last + 1) * HOUR,
  sessions,
  activeMs: sessions * HOUR,
  longestMs: HOUR,
  continued: 0,
});

const file = (sessions: readonly Session[], daily: readonly DailyAggregate[] = []): ExportFile => ({
  sessions: sessions.map((each) => ({ session: each })),
  daily,
  malformed: 0,
});

const hours = (day: number, ...list: number[]) => list.map((hour) => session(day, hour));

async function after(...files: ExportFile[]) {
  const kv = memoryKeyValue();
  const store = await HistoryStore.open(kv, { newDeviceId: () => HERE });
  for (const each of files) await store.merge(each, T0);
  const once = kv.dump();
  await store.merge(files.at(-1) as ExportFile, T0);
  expect(kv.dump()).toEqual(once);
  const { sessions, daily } = store.view(T0);
  return {
    whole: sessions.map((s) => (s.start - (s.start > T0 - 30 * DAY ? RECENT : OLD)) / HOUR),
    days: daily.map((d) => [d.sessions, d.activeMs / HOUR]),
  };
}

describe("a day the history has folded", () => {
  it("takes the rest of it from a later file that has it whole", async () => {
    expect(await after(file(hours(OLD, 0, 1)), file(hours(OLD, 0, 1, 2, 3, 4)))).toEqual({
      whole: [],
      days: [[5, 5]],
    });
  });

  it("gives way to a file with more of it, where the hours cannot tell them apart", async () => {
    expect(await after(file(hours(OLD, 0, 4)), file(hours(OLD, 0, 1, 2, 3, 4)))).toEqual({
      whole: [],
      days: [[5, 5]],
    });
  });

  it("stays beside another part of the same day, folded or whole", async () => {
    const early = folded(OLD, 0, 1, 2);
    const late = { ...folded(OLD, 5, 5, 1), corrected: 1 };
    expect(dailyKey(early)).toBe(dailyKey(late));
    expect((await after(file([], [late]), file([], [early]))).days).toEqual([[3, 3]]);
    expect((await after(file([], [early]), file([], [late]))).days).toEqual([[3, 3]]);
    expect((await after(file(hours(OLD, 5)), file(hours(OLD, 0, 1, 2)))).days).toEqual([[4, 4]]);
  });

  it("counts nothing twice when a file has less of it", async () => {
    expect((await after(file([], [folded(OLD, 0, 4, 5)]), file(hours(OLD, 1, 2)))).days).toEqual([
      [5, 5],
    ]);
  });

  it("does not trust the hours of a session whose clock was set", async () => {
    const moved = hours(OLD, 5).map((s) => ({ ...s, flags: { clockAdjusted: true } }));
    expect((await after(file(hours(OLD, 0)), file(moved))).days).toEqual([[1, 1]]);
  });
});

describe("a session the history has cut", () => {
  const [whole] = hours(RECENT, 0);
  if (!whole) throw new Error("no session");
  const cut = { ...whole, end: whole.start + HOUR / 2, activeMs: HOUR / 2, endReason: "recovered" };

  const playedAfter = async (first: object, second: object) => {
    const store = await HistoryStore.open(memoryKeyValue(), { newDeviceId: () => HERE });
    await store.merge(file([first as Session]), T0);
    await store.correct(store.view(T0).sessions[0]?.id ?? "", 5 * 60_000, T0);
    const report = await store.merge(file([second as Session]), T0);
    expect(await store.merge(file([second as Session]), T0)).toMatchObject({ sessions: 0 });
    const { sessions } = store.view(T0);
    return { report, session: sessions[0], count: sessions.length };
  };

  it("goes on to its end in a later file, with the correction made here", async () => {
    const { report, session: kept, count } = await playedAfter(cut, whole);
    expect(report).toMatchObject({ sessions: 1 });
    expect(count).toBe(1);
    expect(kept).toMatchObject({
      end: whole.end,
      endReason: "stop",
      activeMs: 5 * 60_000,
      corrected: { observedMs: HOUR },
    });
  });

  const MINUTE = HOUR / 60;
  const long = { ...whole, end: whole.start + 2 * HOUR, activeMs: 2 * HOUR };
  const short = { ...long, end: long.start + 10 * MINUTE, activeMs: 10 * MINUTE };
  const other = { ...session(RECENT, 4), activeMs: 30 * MINUTE };
  const files = {
    cut: file([{ ...short, endReason: "recovered" }]),
    total: file([], [{ ...folded(RECENT, 0, 4, 2), activeMs: 150 * MINUTE }]),
    whole: file([long, other]),
  };
  const orders = [
    ["cut", "total", "whole"],
    ["cut", "whole", "total"],
    ["total", "cut", "whole"],
    ["total", "whole", "cut"],
    ["whole", "cut", "total"],
    ["whole", "total", "cut"],
  ] as const;

  it.each(orders)(
    "never adds up with a day that counted it whole: %s, %s, %s",
    async (...order) => {
      const store = await HistoryStore.open(memoryKeyValue(), { newDeviceId: () => HERE });
      const minutes = () => {
        const { sessions, daily } = store.view(T0);
        return [...sessions, ...daily].reduce((sum, each) => sum + each.activeMs, 0) / MINUTE;
      };
      for (const name of [...order, ...order]) await store.merge(files[name], T0);
      expect(minutes()).toBe(150);
    },
  );

  it("is told in doubt when a folded day may hold the rest of it", async () => {
    const store = await HistoryStore.open(memoryKeyValue(), { newDeviceId: () => HERE });
    for (const each of [files.cut, files.total]) await store.merge(each, T0);
    expect(await store.merge(files.whole, T0)).toMatchObject({ doubtful: 1 });
  });

  it.each([
    ["a shorter copy", whole, cut],
    ["one that did not end cut", { ...cut, endReason: "stop" }, whole],
    ["another start", cut, { ...whole, start: whole.start + 1000 }],
  ])("stays as it is with %s", async (_what, first, second) => {
    expect((await playedAfter(first, second)).report).toMatchObject({ sessions: 0 });
  });
});

describe("a day folded in another time zone", () => {
  const WEST = 180;
  /** Eleven at night, UTC. */
  const late = [session(OLD, 11), session(OLD, 13)];

  async function foldedAt(tzOffsetMin: number) {
    const store = await HistoryStore.open(memoryKeyValue(), { newDeviceId: () => HERE });
    await store.merge(file(late), T0, {}, tzOffsetMin);
    return store;
  }
  const count = (store: HistoryStore) =>
    store.view(T0).daily.reduce((total, d) => total + d.sessions, 0);

  it.each([
    [0, WEST],
    [WEST, 0],
    [WEST, -330],
  ])("counts its sessions once, folded at %i and read at %i", async (then, now) => {
    const store = await foldedAt(then);
    expect(await store.merge(file(late), T0, {}, now)).toMatchObject({ sessions: 0 });
    expect(count(store)).toBe(2);
    const days = readExport(
      exportHistory({ view: (await foldedAt(now)).view(T0), now: T0, tzOffsetMin: now }),
    );
    await store.merge(days as ExportFile, T0, {}, now);
    expect(count(store)).toBe(2);
  });

  it("takes what is new of it", async () => {
    const store = await foldedAt(0);
    await store.merge(file([...late, session(OLD, 15)]), T0, {}, WEST);
    expect(count(store)).toBe(3);
  });
});

describe("what neither side covers", () => {
  it("keeps the fuller part of a day and says one is in doubt", async () => {
    const store = await HistoryStore.open(memoryKeyValue(), { newDeviceId: () => HERE });
    await store.merge(file(hours(OLD, 0, 5)), T0);
    const fuller = file([], [folded(OLD, 0, 4, 4)]);
    const other = file([], [folded(OLD, 3, 7, 2)]);
    expect(await store.merge(fuller, T0)).toEqual({
      sessions: 0,
      daily: 1,
      malformed: 0,
      doubtful: 1,
    });
    expect(await store.merge(other, T0)).toEqual({
      sessions: 0,
      daily: 0,
      malformed: 0,
      doubtful: 1,
    });
    expect(store.view(T0).daily).toMatchObject([{ sessions: 4 }]);
  });
});

describe("a corrected session of a day that comes folded", () => {
  const MINUTE = HOUR / 60;

  async function heldWith(minutes: number, day: DailyAggregate) {
    const store = await HistoryStore.open(memoryKeyValue(), { newDeviceId: () => HERE });
    const [one] = hours(RECENT, 0);
    await store.merge(file(one ? [one] : []), T0);
    await store.correct(store.view(T0).sessions[0]?.id ?? "", minutes * MINUTE, T0);
    await store.merge(file([], [day]), T0);
    const { sessions, daily } = store.view(T0);
    return [...sessions, ...daily].reduce((sum, each) => sum + each.activeMs, 0) / MINUTE;
  }

  it.each([200, 5])("takes the %i minutes the day counted from it", async (minutes) => {
    const day = { ...folded(RECENT, 0, 1, 2), activeMs: (60 + minutes) * MINUTE, corrected: 1 };
    expect(await heldWith(minutes, day)).toBe(60 + minutes);
  });

  it.each([200, 5])(
    "takes the observed time when corrected to %i after the day",
    async (minutes) => {
      expect(await heldWith(minutes, folded(RECENT, 0, 1, 2))).toBe(60 + minutes);
    },
  );
});

describe("a day the history has whole", () => {
  it("keeps its sessions and takes what a folded day has besides them", async () => {
    const day = folded(RECENT, 0, 4, 5);
    expect(await after(file(hours(RECENT, 3, 4)), file([], [day]))).toEqual({
      whole: [3, 4],
      days: [[3, 3]],
    });
    expect(
      (await after(file(hours(RECENT, 3, 4)), file([], [{ ...day, sessions: 2 }]))).days,
    ).toEqual([]);
  });

  it("is whole again once a file has whole what was folded of it", async () => {
    const day = folded(RECENT, 0, 4, 5);
    const all = file(hours(RECENT, 0, 1, 2, 3, 4));
    expect(await after(file(hours(RECENT, 3, 4)), file([], [day]), all)).toEqual({
      whole: [0, 1, 2, 3, 4],
      days: [],
    });
  });
});
