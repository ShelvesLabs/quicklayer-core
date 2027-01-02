import { describe, expect, it } from "vitest";
import { DEFAULT_RETENTION, type RetentionPolicy } from "../../src/history/records";
import { foldIntoDaily } from "../../src/history/records";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import { aggregate, rank } from "../../src/ranking/ranker";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { rng, T0 } from "../helpers";

const GAMES = [101, 102, 103, 104, 105, 106];
const DEVICE = "d".repeat(32);

/** A month of play: popular games more often, all deterministic. */
async function filledStore(policy: Partial<RetentionPolicy>, seed = 7): Promise<HistoryStore> {
  const store = await HistoryStore.open(memoryKeyValue(), {
    policy: { maxRawEvents: 5000, ...policy },
  });
  await store.startRun();
  const r = rng(seed);
  for (let t = T0 - 29 * DAY; t < T0 - 7 * HOUR; t += Math.floor((2 + r() * 6) * HOUR)) {
    const game = GAMES[Math.min(GAMES.length - 1, Math.floor(r() * r() * GAMES.length))];
    const minutes = 10 + Math.floor(r() * 120);
    await store.append(
      {
        kind: "app.start",
        appId: game,
        name: `Game ${game} with a long display name to use storage`,
      },
      t,
      t,
      true,
    );
    await store.append({ kind: "idle", state: "active" }, t + 1, t + 1, true);
    await store.append(
      { kind: "app.stop", appId: game },
      t + minutes * MINUTE,
      t + minutes * MINUTE,
      true,
    );
  }
  await store.save();
  return store;
}

function ranking(store: HistoryStore) {
  const view = store.view(T0);
  return rank({ sessions: view.sessions, daily: view.daily, open: view.open, now: T0 });
}

describe("quota", () => {
  it("defaults to a 1 MB quota and 30 days of retention", () => {
    expect(DEFAULT_RETENTION.quotaBytes).toBe(1_000_000);
    expect(DEFAULT_RETENTION.retentionDays).toBe(30);
  });

  it("folds old sessions into daily aggregates to stay under the quota", async () => {
    const roomy = await filledStore({});
    await roomy.compact(T0);
    const before = roomy.bytes();
    const quota = Math.floor(before * 0.6);
    const tight = await filledStore({ quotaBytes: quota });
    const report = await tight.compact(T0);
    expect(report.bytes).toBeLessThanOrEqual(quota);
    expect(report.folded).toBeGreaterThan(0);
    expect(report.quotaDeleted).toBe(0);
    const view = tight.view(T0);
    expect(view.daily.length).toBeGreaterThan(0);
    expect(view.sessions.every((s) => s.end >= T0 - 7 * DAY)).toBe(true);
  });

  it("keeps the ranking stable within tolerance after folding", async () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const roomy = await filledStore({}, seed);
      await roomy.compact(T0);
      const tight = await filledStore({ quotaBytes: Math.floor(roomy.bytes() * 0.5) }, seed);
      await tight.compact(T0);
      const a = ranking(roomy);
      const b = ranking(tight);
      expect(b.cards.map((c) => c.appId)).toEqual(a.cards.map((c) => c.appId));
      for (const [i, c] of b.cards.entries())
        expect(Math.abs(c.score - a.cards[i].score)).toBeLessThanOrEqual(0.05);
    }
  });

  it("deletes the oldest daily aggregates only when folding is not enough", async () => {
    const store = await filledStore({ quotaBytes: 4000 });
    const report = await store.compact(T0);
    expect(report.quotaDeleted).toBeGreaterThan(0);
    const view = store.view(T0);
    expect(view.sessions.filter((s) => s.end < T0 - 6 * HOUR)).toEqual([]);
    if (view.daily.length > 1) {
      const ends = view.daily.map((d) => d.end);
      expect(Math.min(...ends)).toBeGreaterThan(T0 - 29 * DAY);
    }
    expect(store.bytes()).toBeLessThanOrEqual(4000 + 5000);
  });

  it("folds sessions above the session cap instead of dropping them", async () => {
    const store = await filledStore({ maxSessions: 20 });
    const report = await store.compact(T0);
    expect(report.folded).toBeGreaterThan(0);
    const view = store.view(T0);
    const total = view.sessions.length + view.daily.reduce((n, d) => n + d.sessions, 0);
    const roomy = await filledStore({});
    await roomy.compact(T0);
    expect(total).toBe(roomy.view(T0).sessions.length);
  });

  it("persists, purges and expires daily aggregates", async () => {
    const kv = memoryKeyValue();
    const store = await HistoryStore.open(kv, { policy: { maxSessions: 1 } });
    await store.startRun();
    for (const d of [20, 10, 5]) {
      await store.append({ kind: "app.start", appId: 1 }, T0 - d * DAY, -d * DAY);
      await store.append({ kind: "app.stop", appId: 1 }, T0 - d * DAY + HOUR, -d * DAY + HOUR);
    }
    await store.compact(T0);
    expect((kv.dump().daily as unknown[]).length).toBe(2);
    expect((await HistoryStore.open(kv)).view(T0).daily).toHaveLength(2);
    store.setPolicy({ aggregateDays: 15 });
    const report = await store.compact(T0);
    expect(report.expired).toBe(1);
    expect(store.view(T0).daily).toHaveLength(1);
    await store.purge();
    expect(kv.dump().daily).toBeUndefined();
  });

  const s = (
    appId: number,
    startH: number,
    minutes: number,
    extra: Partial<Session> = {},
  ): Session => ({
    id: `${appId}@${startH}`,
    appId,
    start: T0 + startH * HOUR,
    end: T0 + startH * HOUR + minutes * MINUTE,
    activeMs: minutes * MINUTE,
    idleMs: 0,
    uncertainMs: 0,
    interruptions: 0,
    restarts: 0,
    resumed: false,
    endReason: "stop",
    flags: {},
    firstSeq: startH,
    lastSeq: startH,
    originSeq: startH,
    ...extra,
  });

  it("groups daily aggregates by game and day, merging existing ones", () => {
    const first = foldIntoDaily([], [s(1, 1, 30), s(1, 3, 60), s(2, 2, 10)], DEVICE);
    expect(
      first.map((d) => [
        d.appId,
        d.day,
        d.sessions,
        d.activeMs / MINUTE,
        d.longestMs / MINUTE,
        d.continued,
      ]),
    ).toEqual([
      [1, Math.floor((T0 + HOUR) / DAY), 2, 90, 60, 1],
      [2, Math.floor((T0 + 2 * HOUR) / DAY), 1, 10, 10, 0],
    ]);
    const merged = foldIntoDaily(first, [s(1, 5, 15)], DEVICE);
    expect(merged.find((d) => d.appId === 1)).toMatchObject({ sessions: 3, continued: 2 });
  });

  it("gives the ranker the same aggregates as the sessions they replace", () => {
    const list = [s(1, -100, 40), s(1, -70, 50), s(1, -30, 60), s(2, -20, 90)];
    const fromSessions = aggregate(list, T0);
    const fromDaily = aggregate([], T0, {}, foldIntoDaily([], list, DEVICE));
    expect(fromDaily).toEqual(fromSessions);
  });
});
