import { describe, expect, it } from "vitest";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import { DAY, HOUR } from "../../src/shared/time";
import { T0 } from "../helpers";
import { ACCOUNT, holding, played } from "./changes";

const one = played("1@5", T0 - DAY);

/** A history whose writes from the one told on fail, as many as told. */
async function failing(first: number, count: number) {
  const kv = memoryKeyValue(holding([one]));
  let writes = 0;
  const attempt = () => {
    writes += 1;
    if (writes >= first && writes < first + count) throw new Error("busy");
  };
  const store = await HistoryStore.open({
    ...kv,
    set: async (key, value) => {
      attempt();
      await kv.set(key, value);
    },
    remove: async (key) => {
      attempt();
      await kv.remove(key);
    },
  });
  return { kv, store, writes: () => writes };
}

type Store = HistoryStore;

const FIRSTS: readonly (readonly [string, (store: Store) => Promise<unknown>])[] = [
  ["note", (store) => store.setNote({ session: one.id }, "at the boss", T0)],
  ["state", (store) => store.setGameState(1, "playing", ACCOUNT, T0)],
  ["revision", (store) => store.revise({ kind: "exclude", sessions: [one.id] }, T0)],
];

/** What a view shows that the user gave. */
function given(store: Store) {
  const { notes, revised, sessions, earlier } = store.view(T0);
  const { states = [], games = [], sessions: told = [] } = notes ?? {};
  return { states, games, told, revisions: revised?.revisions ?? [], sessions, earlier };
}

describe.each(FIRSTS)("a first %s that could not be saved", (_what, make) => {
  it("does not show when the history opens again, whichever write failed", async () => {
    const { store, writes } = await failing(Number.POSITIVE_INFINITY, 0);
    await make(store);
    const all = writes();
    expect(all).toBeGreaterThan(1);
    for (let first = 1; first <= all; first++) {
      const { kv, store: held } = await failing(first, 1);
      const before = given(held);
      const refused = await make(held).then(
        () => false,
        () => true,
      );
      await held.flush();
      const again = given(await HistoryStore.open(kv));
      expect(again).toEqual(given(held));
      if (refused) expect(again).toEqual(before);
    }
  });

  it("nor when the storage only came back for a later write", async () => {
    for (const count of [2, 5, 20]) {
      const { kv, store } = await failing(2, count);
      const before = given(store);
      await expect(make(store)).rejects.toThrow();
      await store.flush();
      for (let turn = 0; turn < 20; turn++) await store.setPaused(false).catch(() => undefined);
      expect(given(await HistoryStore.open(kv))).toEqual(before);
    }
  });
});

it("a first change tried again after a failure is kept once", async () => {
  const { kv, store } = await failing(4, 1);
  const note = () => store.setNote({ session: one.id }, "at the boss", T0);
  await expect(note()).rejects.toThrow();
  expect(await note()).toBe(true);
  expect((await HistoryStore.open(kv)).view(T0 + HOUR).notes?.records).toHaveLength(1);
});
