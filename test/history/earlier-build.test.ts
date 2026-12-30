import { describe, expect, it } from "vitest";
import type { SessionChange } from "../../src/history/revisions";
import { openHistoryData } from "../../src/history/storage";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR } from "../../src/shared/time";
import { SEEDS, T0 } from "../helpers";
import { asEarlierBuild } from "./builds";
import { changeAtRandom, HERE, holding, month, played } from "./changes";

const START = T0 - 2 * DAY;
const one = played("1@5", START);
const two = played("2@6", START + 2 * HOUR);

async function historyOf(sessions: readonly Session[]) {
  const kv = memoryKeyValue(holding(sessions));
  return { kv, store: await HistoryStore.open(kv) };
}

const text = (value: unknown) => JSON.stringify(value);
const exclude = (...sessions: string[]) => ({ kind: "exclude", sessions }) as const;

describe("a history with revisions in an earlier build", () => {
  it("is recorded as ever, and its revisions hold again afterwards", async () => {
    const { kv, store } = await historyOf([one, two]);
    await store.revise(exclude(one.id), T0);
    const kept = text(kv.dump().revisions);
    const earlier = await HistoryStore.open(asEarlierBuild(kv));
    expect(earlier.status).toBe("ok");
    await earlier.startRun();
    await earlier.append({ kind: "app.start", appId: 5 }, T0, 0);
    await earlier.append({ kind: "app.stop", appId: 5 }, T0 + HOUR, HOUR);
    const later = T0 + 8 * HOUR;
    await earlier.compact(later);
    expect(earlier.view(later).sessions).toMatchObject([one, two, { appId: 5 }]);
    expect(text(kv.dump().revisions)).toBe(kept);
    const again = await HistoryStore.open(kv);
    expect(again.view(later)).toMatchObject({
      sessions: [two, { appId: 5, activeMs: HOUR }],
      revised: { excluded: [one] },
    });
    expect((await again.revise(exclude(two.id), later)).ok).toBe(true);
  });

  it("drops the revisions of what was folded there, and tells how many", async () => {
    const [old, older] = [played("1@4", T0 - 20 * DAY), played("3@3", T0 - 21 * DAY)];
    const { kv, store } = await historyOf([older, old, one, two]);
    const changes: SessionChange[] = [
      exclude(old.id),
      { kind: "move", sessions: [older.id, one.id], appId: 8 },
    ];
    for (const change of changes)
      expect(await store.revise(change, T0)).toMatchObject({ ok: true });
    const later = T0 + 15 * DAY;
    await (await HistoryStore.open(asEarlierBuild(kv))).compact(later);
    const again = await HistoryStore.open(kv);
    expect(await again.compact(later)).toMatchObject({ orphaned: 1 });
    const { sessions, daily, revised } = again.view(later);
    expect(daily).toMatchObject([
      { appId: 3, sessions: 1, activeMs: older.activeMs },
      { appId: 1, sessions: 1, activeMs: old.activeMs },
    ]);
    expect(sessions).toMatchObject([
      { id: one.id, appId: 8 },
      { id: two.id, appId: 2 },
    ]);
    expect(revised?.revisions).toMatchObject([{ id: `${HERE}/r901` }]);
    expect(await again.compact(later)).not.toHaveProperty("orphaned");
  });

  it("does not show again a session that was not to come back", async () => {
    const { kv, store } = await historyOf([one, two]);
    await store.removeForGood([one.id], T0);
    const earlier = memoryKeyValue({ ...kv.dump(), sessions: [one, two] });
    const again = await HistoryStore.open(earlier);
    expect(again.view(T0).sessions).toEqual([two]);
    await again.compact(T0);
    expect(earlier.dump().sessions).toEqual([two]);
  });

  /** A value as an earlier build leaves it when it finishes a write it does not know. */
  const elsewhere = (value: unknown) => ({ version: 1, revision: 2, updatedAt: 0, value });

  it("ends whole a write it finished, whose revisions it left under another name", async () => {
    const { kv, store } = await historyOf([one, two]);
    await store.revise(exclude(one.id), T0);
    const { revisions: before } = kv.dump();
    const meant = memoryKeyValue(JSON.parse(text(kv.dump())));
    await (await HistoryStore.open(meant)).removeForGood([two.id], T0);
    const { revisions, ...rest } = meant.dump();
    const left = memoryKeyValue({ ...rest, revisions: before, evisions: elsewhere(revisions) });
    const again = await HistoryStore.open(left);
    expect(left.dump()).toEqual(meant.dump());
    expect(again.view(T0)).toEqual((await HistoryStore.open(meant)).view(T0));
    expect(again.view(T0)).toMatchObject({ sessions: [], revised: { excluded: [one] } });
  });

  it("leaves nothing under those names, whatever is there", async () => {
    const six = holding([one]);
    const kv = memoryKeyValue({ ...six, evisions: "x", arlier: { version: 1 } });
    expect((await HistoryStore.open(kv)).status).toBe("ok");
    expect(kv.dump()).toEqual(six);
    const total = { origin: "notebook", appId: 1, activeMs: HOUR, at: T0 };
    const more = memoryKeyValue({ ...six, arlier: elsewhere([total]) });
    await HistoryStore.open(more);
    expect(more.dump()).toEqual({ ...six, earlier: [total] });
  });

  it("opens though the place of the restore points does not answer", async () => {
    const kv = memoryKeyValue(holding([one]));
    const failing = () => Promise.reject(new Error("gone"));
    const data = await openHistoryData(kv, {
      restorePoints: { get: failing, set: failing, remove: failing },
    });
    expect((await HistoryStore.open(kv, { data })).view(T0).sessions).toEqual([one]);
  });

  type View = ReturnType<HistoryStore["view"]>;
  const sum = (items: readonly { activeMs: number }[]) => items.reduce((n, i) => n + i.activeMs, 0);
  const counted = ({ sessions, daily }: View) => [
    sum(sessions) + sum(daily),
    daily.reduce((n, day) => n + day.sessions, sessions.length),
  ];
  const shown = ({ sessions, revised }: View) => [...sessions, ...(revised?.excluded ?? [])];

  it.each(SEEDS.slice(0, 20))("seed %i: what it folded counts once, as observed", async (seed) => {
    const sessions = month(seed);
    const { kv, store } = await historyOf(sessions);
    expect(await changeAtRandom(store, seed, 40)).toBeGreaterThan(10);
    const untouched = memoryKeyValue(holding(sessions));
    const later = T0 + 20 * DAY;
    for (const each of [asEarlierBuild(kv), untouched])
      await (await HistoryStore.open(each)).compact(later);
    const records = ({ sessions, daily, corrections }: Record<string, unknown>) =>
      text([sessions, daily, corrections]);
    expect(records(kv.dump())).toBe(records(untouched.dump()));

    const again = await HistoryStore.open(kv);
    const before = again.view(later);
    const { orphaned = 0 } = await again.compact(later);
    const after = again.view(later);
    expect(orphaned).toBeGreaterThan(0);
    expect(counted(after)).toEqual(counted(before));
    const was = new Map(shown(before).map((s) => [s.id, text(s)]));
    expect(shown(after).map((s) => was.get(s.id))).toEqual(shown(after).map(text));
    expect(was.size).toBe(shown(before).length);
    const reopened = await HistoryStore.open(kv);
    expect(reopened.view(later)).toEqual(after);
    expect(await reopened.compact(later)).not.toHaveProperty("orphaned");
  });
});
