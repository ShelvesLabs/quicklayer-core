import { type Clock as DataClock, zoneClock } from "@shelveslabs/data";
import { describe, expect, expectTypeOf, it } from "vitest";
import { KEYS } from "../../src/history/records";
import { HistoryStore } from "../../src/history/store";
import {
  type DataPlaces,
  type KeyValue,
  openHistoryData,
  type RestorePointClock,
} from "../../src/history/storage";
import { memoryKeyValue, type MemoryKeyValue } from "../../src/platform";
import { DAY, MINUTE } from "../../src/shared/time";
import { T0 } from "../helpers";

/** A store whose writes stop for good after `left` more of them, as a device losing power. */
function cutAfter(inner: KeyValue, left: number): KeyValue {
  const refused = () => {
    if (left-- <= 0) throw new Error("storage gone");
  };
  return {
    get: (key) => inner.get(key),
    set: async (key, value) => {
      refused();
      await inner.set(key, value);
    },
    remove: async (key) => {
      refused();
      await inner.remove(key);
    },
  };
}

const OPTIONS = { policy: { retentionDays: 1 }, newDeviceId: () => "d".repeat(32) };

async function play(store: HistoryStore, start: number, appId: number) {
  await store.append({ kind: "app.start", appId }, start, start);
  await store.append({ kind: "idle", state: "active" }, start + 1, start + 1);
  await store.append({ kind: "app.stop", appId }, start + 30 * MINUTE, start + 30 * MINUTE);
}

/** Two days of play, nothing compacted yet. */
async function playedKv(): Promise<MemoryKeyValue> {
  const kv = memoryKeyValue();
  const store = await HistoryStore.open(kv, OPTIONS);
  await store.startRun();
  await play(store, T0, 1);
  await play(store, T0 + 2 * DAY, 2);
  await store.flush();
  return kv;
}

const history = (kv: MemoryKeyValue) => {
  const dump = kv.dump();
  return Object.fromEntries(Object.values(KEYS).map((key) => [key, dump[key]]));
};

type Step = (store: HistoryStore) => Promise<unknown>;

const compaction: Step = (store) => store.compact(T0 + 3 * DAY);
const purge: Step = (store) => store.purge();

/** The six keys before and after a step that runs whole. */
async function ends(step: Step) {
  const kv = await playedKv();
  const before = history(kv);
  await step(await HistoryStore.open(kv, OPTIONS));
  return { before, after: history(kv) };
}

/** The six keys as they open again after the step was cut at its `left`-th write. */
async function cutAt(step: Step, left: number) {
  const kv = await playedKv();
  const store = await HistoryStore.open(cutAfter(kv, left), OPTIONS);
  const finished = await step(store).then(
    () => true,
    () => false,
  );
  await HistoryStore.open(kv, OPTIONS);
  return { finished, opened: history(kv) };
}

describe.each([
  ["compaction", compaction],
  ["purge", purge],
])("a %s cut at any write", (_name, step) => {
  it("opens as the history before it or after it", async () => {
    const { before, after } = await ends(step);
    expect(after).not.toEqual(before);
    let writes = 0;
    for (let finished = false; !finished; writes++) {
      const cut = await cutAt(step, writes);
      expect([before, after]).toContainEqual(cut.opened);
      finished = cut.finished;
    }
    // The journal, the staged values and the keys themselves: each was a place to cut.
    expect(writes).toBeGreaterThan(3);
  });
});

describe("the capture of a backup", () => {
  it("holds the history and the settings and leaves the caches out", async () => {
    const kv = await playedKv();
    let settings: Record<string, unknown> | undefined = { retentionDays: 30 };
    const data = await openHistoryData(kv, {
      settings: {
        get: () => settings,
        set: (values) => {
          settings = { ...values };
        },
      },
    });
    const exported = await data.exportBackup({ container: "text" });
    if (!exported.ok) throw new Error(exported.code);
    const preview = await data.previewImport(exported.value);
    if (!preview.ok) throw new Error(preview.code);
    const held = Object.entries(preview.value.datasets)
      .filter(([, counts]) => counts.replaces + counts.keeps + counts.adds > 0)
      .map(([id]) => id);
    expect(held.sort()).toEqual([...Object.values(KEYS), "settings"].sort());
    expect(Object.keys(preview.value.datasets)).not.toContain("art");
    expect(Object.keys(preview.value.datasets)).not.toContain("rank");
  });
});

describe("the history's keys", () => {
  it("stay bare beside the library's own", async () => {
    const kv = await playedKv();
    await (await HistoryStore.open(kv, OPTIONS)).compact(T0 + 3 * DAY);
    const dump = kv.dump();
    expect(dump.meta).toMatchObject({ device: expect.any(String) });
    expect(Object.keys(dump).filter((key) => !Object.values<string>(KEYS).includes(key))).toEqual(
      [],
    );
  });
});

describe("the restore points' clock", () => {
  it("takes the data library's clock as it is, and the library takes it back", () => {
    expectTypeOf<DataClock>().toExtend<RestorePointClock>();
    expectTypeOf<RestorePointClock>().toExtend<DataClock>();
    const places: DataPlaces = { clock: zoneClock("UTC") };
    expect(places.clock?.offsetMinutes(T0)).toBe(0);
  });
});
