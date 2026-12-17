// @vitest-environment jsdom
import type { Unsubscribe } from "@deck-shelves/api";
import { afterEach, describe, expect, it } from "vitest";
import { registerHabits } from "../../src/deck-shelves/index";
import type { Engine } from "../../src/engine/engine";
import {
  consumerOnTheGlobal,
  consumerThroughTheClient,
  forgetDeckShelves,
  type StandIn,
  standIn,
} from "./stand-in";
import { weekOfPlay } from "./week";

type Step = "quicklayer" | "global" | "client" | "deck shelves";

function orders(steps: readonly Step[]): Step[][] {
  if (steps.length <= 1) return [[...steps]];
  return steps.flatMap((first) =>
    orders(steps.filter((s) => s !== first)).map((rest) => [first, ...rest]),
  );
}

const ALL = ["quicklayer", "refalen", "refbmeta"];

let engines: Engine[] = [];
let cancels: Unsubscribe[] = [];

afterEach(async () => {
  for (const cancel of cancels) cancel();
  for (const engine of engines) await engine.dispose();
  engines = [];
  cancels = [];
  forgetDeckShelves();
});

async function habits() {
  const { engine } = await weekOfPlay();
  engines.push(engine);
  const cancel = registerHabits(engine);
  cancels.push(cancel);
  return cancel;
}

async function load(order: readonly Step[], ds: StandIn) {
  let cancel: Unsubscribe = () => {};
  const run: Record<Step, () => Promise<void> | void> = {
    quicklayer: async () => {
      cancel = await habits();
    },
    global: consumerOnTheGlobal,
    client: () => void cancels.push(consumerThroughTheClient()),
    "deck shelves": () => ds.start(),
  };
  for (const step of order) await run[step]();
  return cancel;
}

const ids = (ds: StandIn) => [...ds.providers.keys()].sort();

describe("QuickLayer beside the reference consumers", () => {
  it.each(orders(["quicklayer", "global", "client", "deck shelves"]))(
    "loaded as %s, %s, %s, %s: mounted once, again after each restart, gone when canceled",
    async (...order) => {
      const ds = standIn();
      const cancel = await load(order, ds);
      expect(ids(ds)).toEqual(ALL);
      expect(ds.mounts.get("QuickLayer")).toBe(1);
      expect([...ds.sources.keys()]).toEqual(["quicklayer.played"]);

      ds.teardown();
      expect(ids(ds)).toEqual([]);
      expect(ds.sources.size).toBe(0);
      ds.start();
      expect(ids(ds)).toEqual(ALL);
      expect(ds.mounts.get("QuickLayer")).toBe(2);

      cancel();
      expect(ids(ds)).toEqual(["refalen", "refbmeta"]);
      expect(ds.sources.size).toBe(0);
      ds.teardown();
      ds.start();
      expect(ids(ds)).toEqual(["refalen", "refbmeta"]);
    },
  );
});

describe("QuickLayer across Deck Shelves' lifetimes", () => {
  it("is mounted again by an updated Deck Shelves", async () => {
    const first = standIn();
    first.start();
    await habits();
    first.teardown();
    const updated = standIn("5.1.0");
    updated.start();
    expect([...updated.providers.keys()]).toEqual(["quicklayer"]);
  });

  it("is never mounted when canceled before Deck Shelves loads", async () => {
    const ds = standIn();
    const cancel = await habits();
    cancel();
    ds.start();
    expect(ds.mounts.has("QuickLayer")).toBe(false);
  });

  it("takes the place of its earlier copy when that copy canceled first", async () => {
    const ds = standIn();
    ds.start();
    const earlier = await habits();
    earlier();
    await habits();
    expect(ds.mounts.get("QuickLayer")).toBe(2);
    expect(ds.refused).toEqual([]);
    expect([...ds.providers.keys()]).toEqual(["quicklayer"]);
  });

  it("is refused while an earlier copy that never canceled still stands", async () => {
    const ds = standIn();
    ds.start();
    await habits();
    await habits();
    expect(ds.refused).toEqual(["QuickLayer"]);
    expect(ds.mounts.get("QuickLayer")).toBe(1);
  });

  it("answers Deck Shelves through the mounted provider", async () => {
    const ds = standIn();
    ds.start();
    await habits();
    const provider = ds.providers.get("quicklayer");
    const fields = provider?.fields.map((f) => f.id) ?? [];
    const answer = await provider?.resolve(
      { scope: "game", entities: ["1"], fields, account: null, revision: 0 },
      new AbortController().signal,
    );
    expect(answer?.complete).toBe(true);
    expect(Object.keys(answer?.cells["1"] ?? {})).toEqual(fields);
  });
});
