import { describe, expect, it } from "vitest";
import type { ExportFile } from "../../src/history/import";
import type { DailyAggregate } from "../../src/history/records";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { Session } from "../../src/sessions/sessions";
import { DAY, MINUTE } from "../../src/shared/time";
import { T0 } from "../helpers";

const HERE = "e".repeat(32);
const OTHER = "f".repeat(32);

const theirs = (from: number, to: number, more: Partial<Session> = {}): Session => ({
  id: `${OTHER}/1@1`,
  appId: 7,
  device: OTHER,
  start: T0 + from * MINUTE,
  end: T0 + to * MINUTE,
  activeMs: (to - from) * MINUTE,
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
  ...more,
});

const file = (session: Session, daily: readonly DailyAggregate[] = []): ExportFile => ({
  sessions: [{ session }],
  daily,
  malformed: 0,
});

/** The other edition's day, folded, which may have counted any of its sessions. */
const day: DailyAggregate = {
  appId: 7,
  day: Math.floor(T0 / DAY),
  device: OTHER,
  start: T0 - 10 * MINUTE,
  end: T0 + 300 * MINUTE,
  sessions: 2,
  activeMs: 150 * MINUTE,
  longestMs: 90 * MINUTE,
  continued: 0,
};

/** A history that recorded one game between two minutes. */
async function recorded(from: number, to: number) {
  const store = await HistoryStore.open(memoryKeyValue(), { newDeviceId: () => HERE });
  await store.startRun();
  const at = (minute: number) => [T0 + minute * MINUTE, T0 + minute * MINUTE] as const;
  await store.append({ kind: "app.start", appId: 7, name: "Game" }, ...at(from));
  await store.append({ kind: "app.stop", appId: 7 }, ...at(to));
  const shown = (now: number) =>
    store
      .view(T0 + now * MINUTE)
      .sessions.map((s) => [(s.start - T0) / MINUTE, (s.end - T0) / MINUTE]);
  return { store, shown };
}

describe("joining another edition's file", () => {
  it("remembers the edition on this device once, also with nothing new to bring", async () => {
    const kv = memoryKeyValue();
    const store = await HistoryStore.open(kv, { newDeviceId: () => HERE });
    const empty = { sessions: [], daily: [], malformed: 0, device: OTHER };
    expect((await store.join(empty, T0))?.isNew).toBe(true);
    expect((await store.join(empty, T0))?.isNew).toBe(false);
    const again = await HistoryStore.open(kv);
    expect(again.view(T0)).toMatchObject({ device: HERE, otherEditions: [OTHER] });
  });

  it("leaves for later a play the last session here may take in", async () => {
    const { store, shown } = await recorded(0, 20);
    const coming = file(theirs(24, 40));
    const gap = { mergeGapMs: 10 * MINUTE };
    expect(await store.join(coming, T0 + 25 * MINUTE, gap)).toEqual({
      isNew: false,
      isWhole: false,
    });
    expect(shown(25)).toEqual([[0, 20]]);
    expect(await store.join(coming, T0 + 60 * MINUTE, gap)).toEqual({ isNew: true, isWhole: true });
    expect(shown(60)).toEqual([
      [0, 20],
      [24, 40],
    ]);
  });

  it("counts once the minutes two sessions held here share", async () => {
    const { store, shown } = await recorded(0, 82);
    const a = theirs(21, 91);
    await store.merge(file(a), T0 + 200 * MINUTE);
    expect(shown(200)).toEqual([
      [0, 82],
      [21, 91],
    ]);
    const handed = { ...file(a), device: OTHER };
    expect((await store.join(handed, T0 + 200 * MINUTE))?.isNew).toBe(true);
    const once = [
      [0, 82],
      [82, 91],
    ];
    expect(shown(200)).toEqual(once);
    expect((await store.join(handed, T0 + 200 * MINUTE))?.isNew).toBe(false);
    expect(shown(200)).toEqual(once);
  });

  it("lets no session go for one that does not come in", async () => {
    const { store, shown } = await recorded(0, 20);
    await store.merge({ sessions: [], daily: [day], malformed: 0 }, T0 + 60 * MINUTE);
    await store.join(file(theirs(0, 40)), T0 + 60 * MINUTE);
    expect(shown(60)).toEqual([[0, 20]]);
  });

  it("lets none go for one that stays shorter here than in the file", async () => {
    const { store, shown } = await recorded(30, 60);
    const cut = theirs(0, 30, { endReason: "recovered" });
    await store.merge(file(cut), T0 + 90 * MINUTE);
    await store.merge({ sessions: [], daily: [day], malformed: 0 }, T0 + 90 * MINUTE);
    await store.join(file(theirs(0, 60)), T0 + 90 * MINUTE);
    expect(shown(90)).toEqual([
      [0, 30],
      [30, 60],
    ]);
  });
});

describe("a deletion made in another edition", () => {
  const at = (minute: number) => [T0 + minute * MINUTE, T0 + minute * MINUTE] as const;

  /** A game with two sleeps in it, closed at a minute or still open. */
  async function slept(closed: number | null) {
    const store = await HistoryStore.open(memoryKeyValue(), { newDeviceId: () => HERE });
    await store.startRun();
    await store.append({ kind: "app.start", appId: 7, name: "Game" }, ...at(0));
    for (const [down, up] of [
      [40, 100],
      [130, 160],
    ]) {
      await store.append({ kind: "suspend" }, ...at(down));
      await store.append({ kind: "resume" }, ...at(up));
    }
    if (closed !== null) await store.append({ kind: "app.stop", appId: 7 }, ...at(closed));
    const shown = () => {
      const { sessions, open } = store.view(T0 + 210 * MINUTE);
      return [...sessions, ...open].map((s) => [
        s.id,
        (s.start - T0) / MINUTE,
        Math.round(s.activeMs / MINUTE),
      ]);
    };
    return { store, shown };
  }

  it.each([
    ["closed", 200, 99],
    ["open", null, 100],
  ] as const)("keeps the rest of a session it falls in: %s", async (_name, closed, left) => {
    const { store, shown } = await slept(closed);
    const [[id]] = shown();
    await store.forget(T0 + 20 * MINUTE, T0 + 210 * MINUTE);
    expect(shown()).toEqual([[id, 20, left]]);
    await store.compact(T0 + 5_000 * MINUTE);
    expect(shown()).toEqual([[id, 20, left]]);
  });

  it("does the same with one the log tells of no more", async () => {
    const { store, shown } = await recorded(0, 60);
    await store.compact(T0 + 5_000 * MINUTE);
    await store.forget(T0 + 20 * MINUTE, T0 + 5_000 * MINUTE);
    expect(shown(5_000)).toEqual([[20, 60]]);
    await store.forget(T0 + 60 * MINUTE, T0 + 5_000 * MINUTE);
    expect(shown(5_000)).toEqual([]);
  });
});
