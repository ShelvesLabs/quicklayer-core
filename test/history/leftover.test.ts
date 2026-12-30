import { describe, expect, it } from "vitest";
import type { ImportPlan } from "../../src/history/plan";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { rng, SEEDS, T0 } from "../helpers";
import { asEarlierBuild } from "./builds";
import { changeAtRandom, HERE, holding, month, played } from "./changes";

const one = played("1@5", T0 - 3 * DAY);
const two = played("2@6", T0 - 2 * DAY);
const three = played("3@7", T0 - DAY);

const totals: ImportPlan = {
  origin: "notebook",
  sessions: [],
  days: [],
  totals: [{ appId: 4, name: "Tide Garden", activeMs: 40 * HOUR }],
  leftOut: [],
};

const added = {
  kind: "add",
  appId: 9,
  name: "Tide Garden",
  start: T0 - 5 * HOUR,
  end: T0 - 4 * HOUR,
  activeMs: HOUR,
} as const;

/** A history with a session added, one deleted for good and an earlier total. */
async function edited(sessions: readonly Session[] = [one, two, three]) {
  const kv = memoryKeyValue(holding(sessions));
  const store = await HistoryStore.open(kv);
  await store.revise(added, T0);
  if (sessions.length > 0) await store.removeForGood([sessions[0].id], T0);
  await store.mergePlan(totals, T0);
  return { kv, store };
}

const keys = (kv: { dump(): Record<string, unknown> }) => Object.keys(kv.dump()).sort();
const BESIDE = ["earlier", "revisions"];
const besideIn = (kv: { dump(): Record<string, unknown> }) =>
  keys(kv).filter((key) => BESIDE.includes(key));

/** An hour of a game from `at`, as a build records it. */
async function play(store: HistoryStore, at: number, appId = 5) {
  await store.startRun();
  await store.append({ kind: "app.start", appId }, at, at - T0);
  await store.append({ kind: "app.stop", appId }, at + HOUR, at - T0 + HOUR);
}

describe("what is kept beside the six keys", () => {
  it("goes with a purge, read or not", async () => {
    const { kv, store } = await edited();
    expect(besideIn(kv)).toEqual(BESIDE);
    await store.purge();
    expect(keys(kv)).toEqual(["meta", "prefs"]);
    const held = (await edited()).kv.dump();
    const newer = memoryKeyValue({ ...held, meta: { ...holding([]).meta, schema: 4 } });
    const unread = await HistoryStore.open(newer);
    expect(unread.status).toBe("read-only");
    await unread.purge();
    expect(keys(newer)).toEqual(["meta", "prefs"]);
  });

  it("goes on opening after an earlier build's purge, and no number comes back", async () => {
    const { kv, store } = await edited();
    const given = store.view(T0).revised?.revisions.map((r) => r.id);
    await (await HistoryStore.open(asEarlierBuild(kv))).purge();
    expect(besideIn(kv)).toEqual(BESIDE);
    const again = await HistoryStore.open(kv);
    expect(keys(kv)).toEqual(["meta", "prefs"]);
    const view = again.view(T0);
    expect([view.sessions, view.revised, view.earlier]).toEqual([[], undefined, undefined]);
    const outcome = await again.revise(added, T0);
    expect(given).not.toContain(outcome.ok && outcome.revision);
  });

  it("is taken out after that purge and more play, which stays", async () => {
    const { kv } = await edited();
    const earlier = await HistoryStore.open(asEarlierBuild(kv));
    await earlier.purge();
    await play(earlier, T0 + DAY);
    await earlier.compact(T0 + 5 * DAY);
    const again = await HistoryStore.open(kv);
    expect(besideIn(kv)).toEqual([]);
    const view = again.view(T0 + 5 * DAY);
    expect(view.sessions).toMatchObject([{ appId: 5, activeMs: HOUR }]);
    expect([view.revised, view.earlier]).toEqual([undefined, undefined]);
  });

  it.each([3, 45, 400])("stays %i days into an earlier build that purged nothing", async (days) => {
    const { kv, store } = await edited();
    const before = JSON.stringify(store.view(T0).earlier);
    const earlier = await HistoryStore.open(asEarlierBuild(kv));
    await play(earlier, T0 + DAY);
    const later = T0 + days * DAY;
    await earlier.compact(later);
    const again = await HistoryStore.open(kv);
    expect(besideIn(kv)).toEqual(BESIDE);
    expect(JSON.stringify(again.view(later).earlier)).toBe(before);
    expect(again.view(later).revised?.retired).toContain(`${HERE}/@5`);
  });

  it("stays when the history had no session to tell a purge by", async () => {
    const { kv } = await edited([]);
    expect(kv.dump().revisions).not.toHaveProperty("seen");
    const earlier = await HistoryStore.open(asEarlierBuild(kv));
    await earlier.purge();
    await play(earlier, T0 + DAY);
    await earlier.compact(T0 + 5 * DAY);
    const again = await HistoryStore.open(kv);
    expect(again.view(T0 + 5 * DAY)).toMatchObject({
      sessions: [{ appId: 9 }, { appId: 5 }],
      earlier: [{ appId: 4 }],
    });
  });

  it("goes when its value does not read, the earlier time staying", async () => {
    const { kv } = await edited();
    const damaged = memoryKeyValue({ ...kv.dump(), revisions: "x" });
    const store = await HistoryStore.open(damaged);
    expect(besideIn(damaged)).toEqual(["earlier"]);
    expect(store.view(T0)).toMatchObject({ sessions: [two, three], earlier: [{ appId: 4 }] });
    await store.compact(T0);
    expect(damaged.dump().revisions).toMatchObject({ list: [], seen: three.end });
  });

  it.each([
    ["no meta", { meta: undefined }],
    ["a meta that does not read", { meta: "x" }],
    ["a version with no way up", { meta: { ...holding([]).meta, schema: 0 } }],
  ])("goes with a history reset for %s", async (_why, over) => {
    const { kv } = await edited();
    const broken = memoryKeyValue({ ...kv.dump(), ...over });
    const store = await HistoryStore.open(broken);
    expect(store.status).toBe("reset");
    expect(besideIn(broken)).toEqual([]);
    expect((await HistoryStore.open(broken)).view(T0)).toMatchObject({ sessions: [] });
  });

  const text = (value: unknown) => JSON.stringify(value);
  const six = (kv: { dump(): Record<string, unknown> }) => {
    const { raw, sessions, daily, corrections } = kv.dump();
    return text([raw, sessions, daily, corrections]);
  };

  async function dayOf(store: HistoryStore, next: () => number, day: number) {
    if (next() < 0.6) await play(store, T0 + day * DAY + Math.floor(next() * 600) * MINUTE);
    if (next() < 0.5) await store.compact(T0 + (day + 1) * DAY);
  }

  /** Some weeks of play and compactions in a build that knows only the six keys, with a purge
   *  on the day given. */
  async function earlierWeeks(store: HistoryStore, seed: number, purgeOn: number) {
    const next = rng(seed);
    const days = 3 + Math.floor(next() * 60);
    for (let day = 1; day <= days; day++) {
      if (day === purgeOn) await store.purge();
      await dayOf(store, next, day);
    }
    const now = T0 + (days + 3) * DAY;
    await store.compact(now);
    return now;
  }

  /** A month edited at random with an earlier total, then those weeks. */
  async function through(seed: number, purgeOn: number) {
    const kv = memoryKeyValue(holding(month(seed)));
    const store = await HistoryStore.open(kv);
    await changeAtRandom(store, seed, 20);
    await store.mergePlan(totals, T0);
    const beside = text([kv.dump().revisions, kv.dump().earlier]);
    const earlier = await HistoryStore.open(asEarlierBuild(kv));
    const now = await earlierWeeks(earlier, seed, purgeOn);
    return { kv, beside, now, read: earlier.view(now) };
  }

  it.each(SEEDS.slice(0, 20))("seed %i: stays whole where nothing was purged", async (seed) => {
    const { kv, beside, now } = await through(seed, 0);
    const records = six(kv);
    const again = await HistoryStore.open(kv);
    expect(six(kv)).toBe(records);
    expect(text([kv.dump().revisions, kv.dump().earlier])).toBe(beside);
    expect(again.view(now)).toMatchObject({ earlier: [{ appId: 4 }], device: HERE });
  });

  it.each(SEEDS.slice(0, 20))("seed %i: goes after a purge, and takes no play", async (seed) => {
    const { kv, now, read } = await through(seed, 1 + (seed % 5));
    const records = six(kv);
    const again = await HistoryStore.open(kv);
    expect(six(kv)).toBe(records);
    expect(besideIn(kv)).toEqual([]);
    const { report: _built, ...view } = again.view(now);
    const { report: _same, ...before } = read;
    expect(view).toEqual(before);
    await again.compact(now);
    expect(besideIn(kv)).toEqual([]);
  });
});
