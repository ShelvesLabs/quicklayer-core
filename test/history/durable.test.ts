import { describe, expect, it } from "vitest";
import { exportHistory } from "../../src/history/export";
import {
  DEFAULT_RETENTION,
  foldIntoDaily,
  KEYS,
  type DailyAggregate,
} from "../../src/history/records";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import { rank } from "../../src/ranking/ranker";
import type { RawEvent } from "../../src/sessions/events";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { T0 } from "../helpers";

const DEVICE = "d".repeat(32);
const ACCOUNT_A = "a".repeat(32);
const ACCOUNT_B = "b".repeat(32);

const open = (kv = memoryKeyValue(), policy = {}) =>
  HistoryStore.open(kv, { policy, newDeviceId: () => DEVICE });

async function play(store: HistoryStore, start: number, minutes: number, appId = 1) {
  await store.append({ kind: "app.start", appId }, start, start);
  await store.append({ kind: "idle", state: "active" }, start + 1, start + 1);
  await store.append(
    { kind: "app.stop", appId },
    start + minutes * MINUTE,
    start + minutes * MINUTE,
  );
}

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

describe("device id", () => {
  it("is made once and kept across a reopen and a purge", async () => {
    const kv = memoryKeyValue();
    const first = await HistoryStore.open(kv);
    expect(first.device).toMatch(/^[0-9a-f]{32}$/);
    await first.purge();
    const again = await HistoryStore.open(kv);
    expect(again.device).toBe(first.device);
    expect(again.view(T0).device).toBe(first.device);
  });
});

describe("repeated events", () => {
  it("stores a start, stop, suspend or resume delivered twice once", async () => {
    const store = await open();
    await store.startRun();
    await store.append({ kind: "app.start", appId: 1 }, T0, 0);
    expect(await store.append({ kind: "app.start", appId: 1 }, T0, 0)).toBeNull();
    await store.append({ kind: "idle", state: "active" }, T0 + 1, 1);
    await store.append({ kind: "suspend" }, T0 + 10 * MINUTE, 10 * MINUTE);
    expect(await store.append({ kind: "suspend" }, T0 + 10 * MINUTE, 10 * MINUTE)).toBeNull();
    await store.append({ kind: "resume" }, T0 + 20 * MINUTE, 10 * MINUTE);
    expect(await store.append({ kind: "resume" }, T0 + 20 * MINUTE, 10 * MINUTE)).toBeNull();
    await store.append({ kind: "app.stop", appId: 1 }, T0 + 50 * MINUTE, 40 * MINUTE);
    expect(
      await store.append({ kind: "app.stop", appId: 1 }, T0 + 50 * MINUTE, 40 * MINUTE),
    ).toBeNull();
    expect(await store.append({ kind: "app.start", appId: 2 }, T0, 0)).not.toBeNull();
    const view = store.view(T0 + HOUR);
    expect(view.sessions.map((s) => [s.appId, s.activeMs])).toEqual([[1, 40 * MINUTE]]);
  });
});

describe("a restart with the game still running", () => {
  it("continues the session when the source dates the game by its first start", async () => {
    const kv = memoryKeyValue();
    const first = await open(kv);
    await first.startRun();
    await first.append({ kind: "app.start", appId: 1 }, T0, 0);
    await first.append({ kind: "idle", state: "active" }, T0 + 1, 1);
    await first.append({ kind: "checkpoint" }, T0 + 10 * MINUTE, 10 * MINUTE);
    await first.flush();
    const second = await open(kv);
    await second.startRun();
    expect(await second.append({ kind: "app.start", appId: 1 }, T0, 0)).not.toBeNull();
    expect(await second.append({ kind: "app.start", appId: 1 }, T0, 0)).toBeNull();
    await second.append({ kind: "idle", state: "active" }, T0 + 12 * MINUTE, 2 * MINUTE);
    await second.append({ kind: "app.stop", appId: 1 }, T0 + 24 * MINUTE, 14 * MINUTE);
    const [session] = second.view(T0 + HOUR).sessions;
    expect(session).toMatchObject({ activeMs: 24 * MINUTE, endReason: "stop" });
    expect(session.flags.endUncertain).toBeUndefined();
  });
});

describe("corrections", () => {
  async function played() {
    const kv = memoryKeyValue();
    const store = await open(kv);
    await store.startRun();
    await play(store, T0 - 3 * HOUR, 50);
    await play(store, T0 - HOUR, 20, 2);
    const id = store.view(T0).sessions[0].id;
    return { kv, store, id };
  }

  it("sets a closed session's time, keeping what was observed", async () => {
    const { store, id } = await played();
    expect(await store.correct(id, 35 * MINUTE, T0)).toBe(true);
    const [session] = store.view(T0).sessions;
    expect(session).toMatchObject({
      activeMs: 35 * MINUTE,
      uncertainMs: 0,
      corrected: { observedMs: 50 * MINUTE, at: T0 },
    });
    expect(store.view(T0).sessions[1].corrected).toBeUndefined();
  });

  it("changes the ranking and the totals it feeds", async () => {
    const { store, id } = await played();
    const before = rank({ ...store.view(T0), now: T0 }, { singleSessionMs: 40 * MINUTE });
    expect(before.cards.map((c) => c.appId)).toEqual([1]);
    await store.correct(id, 10 * MINUTE, T0);
    const after = rank({ ...store.view(T0), now: T0 }, { singleSessionMs: 40 * MINUTE });
    expect(after.cards).toEqual([]);
  });

  it("refuses an open session, an unknown id and a time out of range", async () => {
    const { store, id } = await played();
    await store.append({ kind: "app.start", appId: 3 }, T0 - 10 * MINUTE, T0 - 10 * MINUTE);
    const openId = store.view(T0).open[0].id;
    expect(await store.correct(openId, 5 * MINUTE, T0)).toBe(false);
    expect(await store.correct("9@99", 5 * MINUTE, T0)).toBe(false);
    const session = store.view(T0).sessions.find((s) => s.id === id);
    const longest = Math.floor(((session?.end ?? 0) - (session?.start ?? 0)) / MINUTE) * MINUTE;
    for (const ms of [0, 30 * 1000, longest + MINUTE, 61.5 * MINUTE])
      expect(await store.correct(id, ms, T0)).toBe(false);
    expect(await store.correct(id, longest, T0)).toBe(true);
  });

  it("persists, folds into its daily total as corrected, and leaves with a purge", async () => {
    const { kv, store, id } = await played();
    await store.correct(id, 30 * MINUTE, T0);
    await store.flush();
    expect((await open(kv)).view(T0).sessions[0].activeMs).toBe(30 * MINUTE);
    store.setPolicy({ maxSessions: 0 });
    await store.compact(T0 + DAY);
    expect(store.view(T0 + DAY).daily).toMatchObject([
      { appId: 1, activeMs: 30 * MINUTE, corrected: 1 },
      { appId: 2, activeMs: 20 * MINUTE },
    ]);
    expect(kv.dump()[KEYS.corrections]).toEqual([]);
    await store.correct(id, 30 * MINUTE, T0);
    await store.purge();
    expect(kv.dump()[KEYS.corrections]).toBeUndefined();
  });
});

describe("durable daily totals", () => {
  it("keeps daily totals per account after the detail expires", async () => {
    const store = await open(memoryKeyValue(), { retentionDays: 7 });
    await store.startRun();
    await store.append({ kind: "account", id: ACCOUNT_A }, T0 - 20 * DAY - 1, T0 - 20 * DAY - 1);
    await play(store, T0 - 20 * DAY, 60);
    await store.append(
      { kind: "account", id: ACCOUNT_B },
      T0 - 20 * DAY + 2 * HOUR,
      T0 - 20 * DAY + 2 * HOUR,
    );
    await play(store, T0 - 20 * DAY + 3 * HOUR, 30);
    await store.compact(T0);
    const view = store.view(T0);
    expect(view.sessions).toEqual([]);
    expect(view.daily.map((d) => [d.account, d.device, d.sessions, d.activeMs / MINUTE])).toEqual([
      [ACCOUNT_A, DEVICE, 1, 60],
      [ACCOUNT_B, DEVICE, 1, 30],
    ]);
  });

  it("counts a record past the retention as a daily total before any compaction", async () => {
    const store = await open(memoryKeyValue(), { retentionDays: 7 });
    await store.startRun();
    await play(store, T0 - 6 * DAY - 2 * HOUR, 60);
    await store.compact(T0 - 6 * DAY);
    expect(store.view(T0 - 6 * DAY).daily).toEqual([]);
    const later = store.view(T0 + DAY);
    expect(later.sessions).toEqual([]);
    expect(later.daily).toMatchObject([{ appId: 1, sessions: 1, activeMs: HOUR }]);
  });

  it("drops daily totals past the horizon", async () => {
    const store = await open(memoryKeyValue(), { retentionDays: 7 });
    await store.startRun();
    await play(store, T0 - 800 * DAY, 60, 1);
    await play(store, T0 - 700 * DAY, 60, 2);
    const report = await store.compact(T0);
    expect(report.expired).toBe(1);
    expect(store.view(T0).daily.map((d) => d.appId)).toEqual([2]);
  });

  it("migrates daily totals of the first schema with this device", async () => {
    const kv = memoryKeyValue({
      meta: { schema: 1, nextSeq: 3, run: 1, overflow: 0 },
      daily: [
        {
          id: "910003@d20400",
          appId: 910003,
          start: T0 - 2 * DAY,
          end: T0 - 2 * DAY + HOUR,
          sessions: 1,
          activeMs: HOUR,
          longestMs: HOUR,
          continued: 0,
        },
      ],
    });
    const store = await open(kv);
    expect(store.status).toBe("ok");
    expect(store.view(T0).daily).toMatchObject([{ appId: 910003, day: 20400, device: DEVICE }]);
    expect(kv.dump().meta).toMatchObject({ schema: 2, device: DEVICE });
  });
});

/** A session as the store keeps it, `minutes` long, starting at `start`. */
function record(appId: number, start: number, minutes: number, account?: string): Session {
  const id = `${appId}@${start}`;
  return {
    id,
    appId,
    name: "Starfall Tactics",
    ...(account ? { account } : {}),
    start,
    end: start + minutes * MINUTE,
    activeMs: minutes * MINUTE,
    idleMs: 0,
    uncertainMs: 0,
    interruptions: 0,
    restarts: 0,
    resumed: false,
    endReason: "stop",
    flags: {},
    firstSeq: 1,
    lastSeq: 2,
    originSeq: 1,
  };
}

/** Daily totals of `days` days, `games` games a day, on the days `played` picks. */
function year(days: number, games: number, played: (day: number) => boolean): DailyAggregate[] {
  const playedDays = Array.from({ length: days }, (_, day) => day).filter(played);
  const sessions: Session[] = playedDays.flatMap((day) =>
    Array.from({ length: games }, (_, g) =>
      [18, 21].map((h) => record(910001 + g, T0 - day * DAY + h * HOUR, 45, ACCOUNT_A)),
    ).flat(),
  );
  return foldIntoDaily([], sessions, DEVICE);
}

describe("storage measurements", () => {
  it("one daily total takes 251 bytes, 175 without an account or a name", () => {
    const [full] = year(1, 1, () => true);
    expect(bytes(full)).toBe(251);
    const [bare] = foldIntoDaily([], [{ ...record(1, T0, 45), name: undefined }], DEVICE);
    expect(bytes(bare)).toBe(175);
  });

  it("two heavy years of daily totals fit the quota beside 90 days and a full raw log", () => {
    const heavy = year(365, 3, () => true);
    const typical = year(365, 2, (day) => day % 7 < 4);
    expect(heavy).toHaveLength(1095);
    expect(typical).toHaveLength(418);
    const heavyYear = bytes(heavy);
    expect(heavyYear).toBe(275_941);
    expect(bytes(typical)).toBe(105_337);
    const detail = Array.from({ length: 360 }, (_, i) =>
      record(910001 + (i % 3), T0 - i * 6 * HOUR, 45, ACCOUNT_A),
    );
    const raw: RawEvent[] = Array.from({ length: DEFAULT_RETENTION.maxRawEvents }, (_, i) => ({
      kind: "app.start",
      appId: 4241608999,
      name: "Starfall Tactics",
      seq: 100000 + i,
      run: 40,
      at: T0 + i * MINUTE,
      mono: 3_600_000 + i * MINUTE,
    }));
    const total = 2 * heavyYear + bytes(detail) + bytes(raw);
    expect(bytes(detail)).toBe(115_201);
    expect(bytes(raw)).toBe(246_287);
    expect(total).toBe(913_370);
    expect(total).toBeLessThan(DEFAULT_RETENTION.quotaBytes);
  });

  it("a store with a heavy year past the retention stays under its quota", async () => {
    const store = await open(memoryKeyValue(), { retentionDays: 7 });
    await store.startRun();
    for (let day = 400; day >= 1; day--) {
      for (const app of [1, 2, 3]) await play(store, T0 - day * DAY + app * 2 * HOUR, 45, app);
      await store.compact(T0 - day * DAY + 12 * HOUR);
    }
    const report = await store.compact(T0);
    expect(report.quotaDeleted).toBe(0);
    expect(store.view(T0).daily).toHaveLength((400 - 7) * 3);
    expect(report.bytes).toBeLessThan(DEFAULT_RETENTION.quotaBytes);
    expect(exportHistory({ view: store.view(T0), now: T0, tzOffsetMin: 0 }).length).toBeGreaterThan(
      0,
    );
  }, 240_000);
});
