import { beforeEach, describe, expect, it } from "vitest";
import type { AccountSource, HandedHistory } from "../../src/engine/engine";
import { readExport } from "../../src/history/import";
import { memoryKeyValue } from "../../src/platform";
import { MINUTE } from "../../src/shared/time";
import { flush } from "../helpers";
import {
  client,
  type Edition,
  edition,
  held,
  newTime,
  numbers,
  pass,
  played,
  sessions,
} from "./editions";

let time = newTime();
beforeEach(() => {
  time = newTime();
});

/** An account as an edition names it, known from the start or told later. */
function account(id: string | null) {
  let current = id;
  const listeners = new Set<(id: string | null) => void>();
  const source: AccountSource = {
    current: () => current,
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const tell = (known: string) => {
    current = known;
    for (const listener of listeners) listener(known);
    return flush();
  };
  return { source, tell };
}

const HUB = "a".repeat(32);
const LOADER = "b".repeat(32);
const ANOTHER = "c".repeat(32);

const total = (e: Edition, of?: "signed-in" | "device") =>
  e.engine.summary("month", of ?? "device").activeMs / MINUTE;
const view = (e: Edition) => e.engine.historyView()?.view;
const noteOf = (e: Edition) =>
  (view(e)?.notes?.records ?? []).flatMap((n) => (n.kind === "session-note" ? [n.text] : []));

describe("one account under two names", () => {
  it("shows what the other recorded as this account's, with its cards", async () => {
    const on = client(true);
    const channel = {};
    const loader = await edition(channel, "loader", on.source, undefined, account(LOADER).source);
    await played(on, 1, 60);
    await pass(10);
    await loader.engine.setGameState(1, "playing");
    const hub = await edition(channel, "hub", on.source, undefined, account(HUB).source);
    expect([total(hub, "signed-in"), hub.engine.accounts()]).toEqual([60, [HUB]]);
    expect(hub.engine.rankNow().cards.map((card) => card.appId)).toEqual([1]);
    expect(view(hub)?.notes?.states.map((g) => [g.account, g.state])).toEqual([[HUB, "playing"]]);
    await pass(1);
    await played(on, 2, 20);
    await hub.leave();
    expect([total(loader, "signed-in"), loader.engine.accounts()]).toEqual([80, [LOADER]]);
  });

  it("puts right what came before either name was known", async () => {
    const on = client(true);
    const channel = {};
    const [hubs, loaders] = [account(null), account(LOADER)];
    const loader = await edition(channel, "loader", on.source, undefined, loaders.source);
    await played(on, 1, 60);
    await pass(10);
    const hub = await edition(channel, "hub", on.source, undefined, hubs.source);
    expect(total(hub)).toBe(60);
    await hubs.tell(HUB);
    expect([total(hub, "signed-in"), hub.engine.accounts()]).toEqual([60, [HUB]]);
    expect(loader.engine.accounts()).toEqual([HUB]);
  });

  it("puts right what an edition that left handed over, too", async () => {
    const on = client(true);
    const channel = {};
    const hubs = account(null);
    const loader = await edition(channel, "loader", on.source, undefined, account(LOADER).source);
    await played(on, 1, 60);
    await loader.leave();
    const hub = await edition(channel, "hub", on.source, undefined, hubs.source);
    await hubs.tell(HUB);
    expect([total(hub, "signed-in"), hub.engine.accounts()]).toEqual([60, [HUB]]);
  });

  it("tells whose play it shows when it starts paused", async () => {
    const on = client(true);
    const known = account(LOADER).source;
    const loader = await edition({}, "loader", on.source, undefined, known);
    await played(on, 1, 60);
    await loader.engine.setPaused(true);
    await loader.leave();
    const again = await edition({}, "loader", on.source, loader.kv, known);
    expect(total(again, "signed-in")).toBe(60);
  });

  it("keeps another account apart", async () => {
    const on = client(true);
    const first = await edition({}, "loader", on.source, undefined, account(ANOTHER).source);
    await played(on, 1, 30);
    await pass(10);
    await first.leave();
    const channel = {};
    await edition(channel, "loader", on.source, first.kv, account(LOADER).source);
    await played(on, 1, 60);
    await pass(10);
    const hub = await edition(channel, "hub", on.source, undefined, account(HUB).source);
    expect([total(hub, "signed-in"), total(hub)]).toEqual([60, 90]);
    expect(hub.engine.accounts()).toEqual([ANOTHER, HUB]);
  });
});

describe("a play two editions have a part of", () => {
  it("brings the fuller one in once the session here can go on no more", async () => {
    const on = client(true);
    const channel = {};
    const loader = await edition(channel, "loader", on.source);
    const hub = await edition(channel, "hub", on.source);
    await on.play(1);
    await pass(60);
    await hub.leave();
    await pass(3);
    await on.close(1);
    await pass(2);
    const again = await edition(channel, "hub", on.source, hub.kv);
    expect([again.kept(), loader.kept()]).toEqual([[[1, 60]], [[1, 63]]]);
    await pass(12);
    expect([again.kept(), loader.kept()]).toEqual([[[1, 63]], [[1, 63]]]);
  });

  it("follows a session the other goes on with", async () => {
    const on = client(true);
    const channel = {};
    const loader = await edition(channel, "loader", on.source);
    await played(on, 1, 60);
    const hub = await edition(channel, "hub", on.source);
    expect([hub.kept(), held(loader)]).toEqual([[[1, 60]], [true]]);
    await pass(1);
    await played(on, 1, 140);
    await pass(10);
    expect([hub.kept(), loader.kept()]).toEqual([[[1, 200]], [[1, 200]]]);
  });

  it("follows it as well when the client starts again meanwhile", async () => {
    const on = client(true);
    const before = {};
    const loader = await edition(before, "loader", on.source);
    const hub = await edition(before, "hub", on.source);
    await played(on, 1, 60);
    await hub.leave();
    await loader.leave();
    const channel = {};
    const after = await edition(channel, "hub", on.source, hub.kv);
    await pass(1);
    await on.play(1);
    const other = await edition(channel, "loader", on.source, loader.kv);
    await pass(140);
    await on.close(1);
    await pass(10);
    await after.leave();
    await pass(11);
    expect([after.kept(), other.kept()]).toEqual([[[1, 200]], [[1, 200]]]);
  });

  it("leaves an older edition only what is over", async () => {
    const on = client(true);
    const channel = {};
    const hub = await edition(channel, "hub", on.source);
    await played(on, 2, 20);
    await pass(10);
    await on.play(1);
    await pass(40);
    await hub.leave();
    const left = (version: number) =>
      Reflect.get(channel, Symbol.for(`quicklayer.handover.v${version}`)) as HandedHistory;
    const games = (version: number) =>
      readExport(left(version).text)?.sessions.map(({ session }) => session.appId);
    expect([games(1), games(2)]).toEqual([[2], [2, 1]]);
    expect(Object.keys(left(1)).sort()).toEqual(["from", "text"]);
  });

  it("brings what an older edition left", async () => {
    const on = client(true);
    const old = await edition({}, "loader", on.source);
    await played(on, 1, 30);
    const channel = {};
    const text = old.engine.exportFile()?.text;
    Object.defineProperty(channel, Symbol.for("quicklayer.handover.v1"), {
      value: { from: "older", text },
      configurable: true,
      writable: true,
    });
    expect(sessions(await edition(channel, "hub", on.source))).toEqual([[1, 30]]);
  });

  it("keeps the note of a session that gives its place", async () => {
    const on = client(true);
    const channel = {};
    await edition(channel, "loader", on.source);
    const hub = await edition(channel, "hub", on.source);
    await on.play(1);
    await pass(60);
    await hub.leave();
    await pass(5);
    await on.close(1);
    await pass(10);
    const alone = await edition({}, "hub", on.source, hub.kv);
    const [session] = view(alone)?.sessions ?? [];
    expect(await alone.engine.setNote({ session: session.id }, "last boss")).toBe(true);
    await alone.leave();
    const again = await edition(channel, "hub", on.source, hub.kv);
    expect([sessions(again), noteOf(again)]).toEqual([[[1, 65]], ["last boss"]]);
    const [whole] = view(again)?.sessions ?? [];
    expect(whole.id).not.toBe(session.id);
    expect(await again.engine.setNote({ session: whole.id }, "")).toBe(true);
  });
});

describe("pausing with two editions", () => {
  const paused = (...editions: Edition[]) =>
    editions.map((e) => e.engine.state.get().paused && e.engine.state.get().capture === "paused");

  it("reaches the one that comes later, which records nothing", async () => {
    const on = client(true);
    const channel = {};
    const loader = await edition(channel, "loader", on.source);
    await loader.engine.setPaused(true);
    await on.play(1);
    await pass(5);
    const hub = await edition(channel, "hub", on.source);
    await pass(20);
    expect([paused(loader, hub), on.recording()]).toEqual([[true, true], 0]);
    expect(on.starts()).toBe(1);
    await on.close(1);
    await pass(10);
    expect([loader.kept(), hub.kept()]).toEqual([[], []]);
  });

  it.each(["loader", "hub"] as const)("ends in both when resumed in the %s's", async (owner) => {
    const on = client(true);
    const channel = {};
    const loader = await edition(channel, "loader", on.source);
    const hub = await edition(channel, "hub", on.source);
    await { loader, hub }[owner].engine.setPaused(true);
    expect([paused(loader, hub), on.recording()]).toEqual([[true, true], 0]);
    await on.play(1);
    await pass(30);
    await { loader: hub, hub: loader }[owner].engine.setPaused(false);
    expect([paused(loader, hub), on.recording(), held(hub)]).toEqual([[false, false], 1, [true]]);
    await pass(20);
    await on.close(1);
    expect(sessions(hub)).toEqual([[1, 20]]);
    await hub.leave();
    expect([held(loader), on.recording()]).toEqual([[true], 1]);
  });

  it("follows the last choice made while apart", async () => {
    const on = client(true);
    const before = {};
    const loader = await edition(before, "loader", on.source);
    await loader.engine.setPaused(true);
    const hub = await edition(before, "hub", on.source);
    await loader.drop();
    await pass(1);
    await hub.engine.setPaused(false);
    const again = await edition(before, "loader", on.source, loader.kv);
    expect(paused(again, hub)).toEqual([false, false]);
    await again.drop();
    await pass(1);
    await hub.engine.setPaused(true);
    await hub.drop();
    const channel = {};
    const other = await edition(channel, "loader", on.source, loader.kv);
    const last = await edition(channel, "hub", on.source, hub.kv);
    expect([paused(other, last), on.recording()]).toEqual([[true, true], 0]);
  });
});

describe("deleting with two editions", () => {
  it("reaches one that was away as soon as they meet", async () => {
    const on = client(true);
    const first = {};
    const loader = await edition(first, "loader", on.source);
    await played(on, 1, 30);
    await pass(10);
    await loader.leave();
    const channel = {};
    const hub = await edition(channel, "hub", on.source);
    await pass(5);
    await hub.engine.purge();
    await pass(5);
    await played(on, 2, 10);
    await hub.leave();
    const again = await edition(channel, "loader", on.source, loader.kv);
    expect(sessions(again)).toEqual([[2, 10]]);
  });

  it("brings back no minute of the game still open when another goes on with it", async () => {
    const on = client(true);
    const channel = {};
    const loader = await edition(channel, "loader", on.source);
    const hub = await edition(channel, "hub", on.source);
    await on.play(1);
    await pass(50);
    await hub.engine.purge();
    await pass(10);
    await hub.leave();
    await pass(5);
    await on.close(1);
    expect(total(loader)).toBeLessThanOrEqual(15);
    const again = await edition(channel, "hub", on.source, hub.kv);
    await pass(21);
    expect(total(again)).toBeLessThanOrEqual(15);
  });

  it("brings back none of them either when the client closes right after", async () => {
    const on = client(true);
    const hub = await edition({}, "hub", on.source);
    await on.play(1);
    await pass(50);
    await hub.engine.purge();
    const left = memoryKeyValue(hub.kv.dump());
    await hub.drop();
    const again = await edition({}, "hub", on.source, left);
    await pass(8);
    await on.close(1);
    expect(sessions(again)).toEqual([[1, 8]]);
  });

  it("leaves what a restore point used later brings back", async () => {
    const on = client(true);
    const channel = {};
    const loader = await edition(channel, "loader", on.source);
    const hub = await edition(channel, "hub", on.source);
    await played(on, 1, 30);
    await pass(10);
    const text = hub.engine.exportFile()?.text ?? "";
    await hub.engine.purge();
    await hub.engine.importText(text);
    await loader.drop();
    await edition(channel, "loader", on.source, loader.kv);
    expect(hub.kept()).toEqual([[1, 30]]);
  });
});

/** An edition that leaves, with or without a word, and comes back over its history. */
function comingAndGoing(channel: object, owner: "hub" | "loader", on: ReturnType<typeof client>) {
  const kv = memoryKeyValue();
  let here: Edition | null = null;
  return {
    here: () => (here ? [here] : []),
    async turn(goodbye: boolean) {
      const leaving = here;
      here = leaving ? null : await edition(channel, owner, on.source, kv);
      await (goodbye ? leaving?.leave() : leaving?.drop());
    },
  };
}

/** A game opened and closed, and the time of its sessions: one goes on when the game opens again
 *  within ten minutes. */
function aGame(on: ReturnType<typeof client>) {
  const all: number[][] = [];
  let isOpen = false;
  const open = () => {
    const now = time.clock.now();
    if (now - (all.at(-1)?.[1] ?? 0) < 10 * MINUTE) all[all.length - 1].pop();
    else all.push([now]);
    return on.play(1);
  };
  const close = () => {
    all.at(-1)?.push(time.clock.now());
    return on.close(1);
  };
  const lasted = ([from, to = time.clock.now()]: number[]) => (to - from) / MINUTE;
  return {
    toggle() {
      isOpen = !isOpen;
      return isOpen ? open() : close();
    },
    minutes: () => all.map(lasted).reduce((sum, each) => sum + each, 0),
  };
}

/** The minutes some session tells of again after another. */
function toldAgain(spans: number[][]): number {
  let [end, again] = [0, 0];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    again += Math.max(0, Math.min(end, to) - from) / MINUTE;
    end = Math.max(end, to);
  }
  return again;
}

const sumOf = (here: Edition) => here.kept().reduce((sum, [, minutes]) => sum + minutes, 0);

describe("editions that come and go over the same play", () => {
  it.each([1, 2, 121, 130, 212, 221, 331, 394])("count no minute twice: %i", async (seed) => {
    const draw = numbers(seed);
    const on = client(seed % 4 > 0);
    const channel = {};
    const both = [comingAndGoing(channel, "hub", on), comingAndGoing(channel, "loader", on)];
    const game = aGame(on);
    for (let i = 0; i < 40; i++) {
      await (both[draw(4)]?.turn(draw(3) > 0) ?? game.toggle());
      await pass(1 + draw(14));
      const here = both.flatMap((each) => each.here());
      expect([i, ...here.map((each) => toldAgain(each.spans()))]).toEqual([
        i,
        ...here.map(() => 0),
      ]);
      expect(Math.max(0, ...here.map(sumOf))).toBeLessThanOrEqual(game.minutes() + 0.1);
    }
  });
});
