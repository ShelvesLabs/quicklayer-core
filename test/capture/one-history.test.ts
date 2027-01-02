import { beforeEach, describe, expect, it } from "vitest";
import { type AccountSource, createEngine, type Engine } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import { MINUTE } from "../../src/shared/time";
import { client, type Edition, edition, newTime, numbers, pass, played } from "./editions";

let time = newTime();
beforeEach(() => {
  time = newTime();
});

const ACCOUNT = "a".repeat(32);
const signedIn: AccountSource = { current: () => ACCOUNT, onChange: () => () => undefined };

const all = (engine: Engine) => {
  const read = engine.historyView();
  return read ? [...read.view.sessions, ...read.view.open] : [];
};
const minutes = (engine: Engine) =>
  Math.round(all(engine).reduce((sum, s) => sum + s.activeMs, 0) / MINUTE);
const own = (...editions: Edition[]) => editions.map((e) => minutes(e.own()));
const areTold = (...editions: Edition[]) => editions.map((e) => e.own().state.get().paused);

describe("a pause", () => {
  it("made with the other away is there from its first moment", async () => {
    const on = client(true);
    const loader = await edition({}, "loader", on.source);
    await loader.engine.setPaused(true);
    await loader.drop();
    const channel = {};
    const hub = await edition(channel, "hub", on.source);
    const again = await edition(channel, "loader", on.source, loader.kv);
    expect(areTold(hub, again)).toEqual([true, true]);
    await played(on, 1, 40);
    expect(own(hub, again)).toEqual([0, 0]);
  });

  it("lifted in the other while away holds no more", async () => {
    const on = client(true);
    const channel = {};
    const loader = await edition(channel, "loader", on.source);
    await loader.engine.setPaused(true);
    await loader.drop();
    const hub = await edition(channel, "hub", on.source);
    await pass(1);
    await hub.engine.setPaused(false);
    const again = await edition(channel, "loader", on.source, loader.kv);
    expect(areTold(hub, again)).toEqual([false, false]);
    await hub.leave();
    await played(on, 1, 40);
    expect(own(again)).toEqual([40]);
  });

  it("goes with the edition that leaves, to one that comes later", async () => {
    const on = client(true);
    const channel = {};
    const hub = await edition(channel, "hub", on.source);
    await hub.engine.setPaused(true);
    await hub.leave();
    const loader = await edition(channel, "loader", on.source);
    expect(areTold(loader)).toEqual([true]);
  });

  it("made in one that came and left holds for the next", async () => {
    const on = client(true);
    const loader = await edition({}, "loader", on.source);
    await loader.engine.setPaused(true);
    await loader.drop();
    const channel = {};
    await (await edition(channel, "loader", on.source, loader.kv)).drop();
    expect(areTold(await edition(channel, "hub", on.source))).toEqual([true]);
  });

  it("lifted by one that left records once", async () => {
    const on = client(true);
    const channel = {};
    const loader = await edition(channel, "loader", on.source);
    await loader.engine.setPaused(true);
    await loader.drop();
    const hub = await edition(channel, "hub", on.source);
    await pass(1);
    await hub.engine.setPaused(false);
    await hub.leave();
    const before = on.starts();
    const again = await edition(channel, "loader", on.source, loader.kv);
    expect([on.recording(), on.starts()]).toEqual([1, before + 1]);
    await played(on, 1, 20);
    expect(own(again)).toEqual([20]);
  });

  it("shows what it ended where the capture goes", async () => {
    const on = client(true);
    const channel = {};
    await edition(channel, "loader", on.source);
    await on.play(1);
    await pass(25);
    const hub = await edition(channel, "hub", on.source);
    await hub.engine.setPaused(true);
    await pass(0);
    expect(minutes(hub.engine)).toBe(25);
  });

  it("brought by one that comes ends the play of the one that records", async () => {
    const on = client(true);
    const channel = {};
    const loader = await edition(channel, "loader", on.source);
    await on.play(1);
    await pass(25);
    const hub = await edition({}, "hub", on.source);
    await hub.engine.setPaused(true);
    await hub.drop();
    const again = await edition(channel, "hub", on.source, hub.kv);
    expect([areTold(loader, again), minutes(again.engine)]).toEqual([[true, true], 25]);
  });

  it("leaves no play from before it ended to one that recorded nothing", async () => {
    const on = client(true);
    const channel = {};
    const hub = await edition(channel, "hub", on.source);
    const loader = await edition(channel, "loader", on.source);
    await on.play(1);
    await pass(10);
    await hub.engine.setPaused(true);
    await pass(30);
    await hub.engine.setPaused(false);
    await pass(2);
    // The client went down: nothing was said.
    const again = await edition({}, "loader", on.source, loader.kv);
    await pass(8);
    expect(own(again)).toEqual([20]);
  });

  it.each([true, false])("is no play in what is handed over, the game closed: %s", async (ends) => {
    const on = client(true);
    const channel = {};
    const hub = await edition(channel, "hub", on.source);
    const loader = await edition(channel, "loader", on.source);
    await on.play(1);
    await pass(10);
    await hub.engine.setPaused(true);
    await pass(30);
    if (ends) await on.close(1);
    await pass(30);
    await hub.leave();
    expect(own(loader)).toEqual([10]);
  });

  it("shorter than a restart may take is no play either, and its short ends stay", async () => {
    const on = client(true);
    const hub = await edition({}, "hub", on.source);
    await on.play(1);
    await pass(12);
    await hub.engine.setPaused(true);
    await pass(6);
    await hub.engine.setPaused(false);
    await pass(3);
    await on.close(1);
    expect(hub.kept()).toEqual([
      [1, 12],
      [1, 3],
    ]);
  });

  it.each([true, false])("is no play for one away meanwhile, told a word: %s", async (word) => {
    const on = client(true);
    const channel = {};
    const hub = await edition(channel, "hub", on.source);
    await on.play(1);
    await pass(10);
    await hub.engine.setPaused(true);
    await pass(30);
    await hub.engine.setPaused(false);
    await pass(6);
    await (word ? hub.leave() : hub.drop());
    const loader = await edition(channel, "loader", on.source);
    await pass(10);
    await on.close(1);
    await pass(1);
    expect(own(loader)).toEqual([word ? 26 : 16]);
  });

  it("still learns whose history it is", async () => {
    let tell: (id: string) => void = () => undefined;
    const source: AccountSource = {
      current: () => null,
      onChange: (listener) => {
        tell = listener;
        return () => {
          tell = () => undefined;
        };
      },
    };
    const on = client(true);
    const hub = await edition({}, "hub", on.source, undefined, source);
    await hub.engine.setPaused(true);
    tell(ACCOUNT);
    expect(hub.engine.state.get().account).toBe(ACCOUNT);
  });
});

describe("a deletion during a game", () => {
  it.each([true, false])("counts the rest of it for its account, dated: %s", async (dated) => {
    const on = client(dated);
    const channel = {};
    const hub = await edition(channel, "hub", on.source, undefined, signedIn);
    const loader = await edition(channel, "loader", on.source, undefined, signedIn);
    await on.play(1);
    await pass(20);
    const before = all(hub.engine).map((s) => s.id);
    await hub.engine.purge();
    await pass(40);
    const [now] = all(hub.engine);
    expect([now.flags.startUncertain, before.includes(now.id)]).toEqual([true, false]);
    await on.close(1);
    await pass(10);
    await played(on, 2, 30);
    const read = hub.engine.summary("month", "signed-in");
    expect([read.activeMs / MINUTE, own(hub)]).toEqual([70, [70]]);
    await hub.leave();
    expect(own(loader)).toEqual([70]);
  });

  it("leaves the rest of it to one that was away", async () => {
    const on = client(true);
    const channel = {};
    const hub = await edition(channel, "hub", on.source, undefined, signedIn);
    await on.play(1);
    await pass(20);
    await hub.engine.purge();
    await pass(10);
    await hub.leave();
    const loader = await edition(channel, "loader", on.source, undefined, signedIn);
    await pass(20);
    expect([own(loader), all(loader.own()).map((s) => s.account)]).toEqual([[30], [ACCOUNT]]);
  });
});

describe("a deletion one edition did not hear of", () => {
  it.each([true, false])("leaves every minute since to both, dated: %s", async (dated) => {
    const on = client(dated);
    const channel = {};
    const loader = await edition(channel, "loader", on.source, undefined, signedIn);
    await on.play(1);
    await pass(20);
    await loader.engine.purge();
    await pass(9);
    await loader.drop();
    const hub = await edition(channel, "hub", on.source, undefined, signedIn);
    await pass(30);
    await on.close(1);
    await pass(1);
    const again = await edition(channel, "loader", on.source, loader.kv, signedIn);
    await pass(25);
    expect(own(hub, again)).toEqual([39, 39]);
  });
});

describe("two records of one play", () => {
  it("each keep the minutes only they have", async () => {
    const on = client(true);
    const channel = {};
    const hub = await edition(channel, "hub", on.source);
    const loader = await edition(channel, "loader", on.source);
    await on.play(1);
    await pass(30);
    await loader.drop();
    const again = await edition(channel, "loader", on.source, loader.kv);
    await pass(45);
    await hub.leave();
    await pass(30);
    await on.close(1);
    await pass(15);
    expect(own(again)).toEqual([105]);
    const back = await edition(channel, "hub", on.source, hub.kv);
    await pass(15);
    expect(own(again, back)).toEqual([105, 105]);
  });

  it("tell once of a start learned late", async () => {
    const on = client(true);
    const channel = {};
    const loader = await edition(channel, "loader", on.source);
    await on.play(1);
    await pass(33);
    await loader.drop();
    const hub = await edition(channel, "hub", on.source);
    await pass(9);
    const again = await edition(channel, "loader", on.source, loader.kv, signedIn);
    await pass(13);
    await hub.drop();
    await pass(11);
    expect(own(again)).toEqual([66]);
  });

  it.each([true, false])(
    "tell once of the time one was away, leaving with a word: %s",
    async (word) => {
      const on = client(true);
      const channel = {};
      const hub = await edition(channel, "hub", on.source);
      const loader = await edition(channel, "loader", on.source);
      await on.play(1);
      await pass(40);
      await hub.leave();
      await pass(5);
      const again = await edition(channel, "hub", on.source, hub.kv);
      await pass(2);
      await (word ? loader.leave() : loader.drop());
      await pass(38);
      await on.close(1);
      expect(own(again)).toEqual([85]);
    },
  );

  it("join again after a write that failed", async () => {
    const on = client(true);
    const channel = {};
    const kv = memoryKeyValue();
    let isFull = true;
    const set = async (key: string, value: unknown) => {
      if (isFull && JSON.stringify(value).includes('"appId":1')) throw new Error("full");
      await kv.set(key, value);
    };
    await edition(channel, "loader", on.source);
    await played(on, 1, 30);
    await pass(15);
    const hub = await edition(channel, "hub", on.source, { ...kv, set });
    expect(own(hub)).toEqual([0]);
    isFull = false;
    await pass(11);
    expect(own(hub)).toEqual([30]);
  });
});

describe("a history handed over to one that cannot write it", () => {
  const handedOver = async () => {
    const on = client(true);
    const channel = {};
    const kv = memoryKeyValue();
    const disk = { isFull: true };
    const set = async (key: string, value: unknown) => {
      if (disk.isFull && JSON.stringify(value).includes('"appId":1')) throw new Error("full");
      await kv.set(key, value);
    };
    const loader = await edition(channel, "loader", on.source, { ...kv, set });
    const hub = await edition(channel, "hub", on.source);
    await played(on, 1, 30);
    await pass(15);
    await hub.leave();
    expect([own(loader), hub.kept()]).toEqual([[0], [[1, 30]]]);
    return { channel, disk, hub, kv, loader, on };
  };

  it("is brought once it can", async () => {
    const { disk, loader } = await handedOver();
    disk.isFull = false;
    await pass(11);
    expect(own(loader)).toEqual([30]);
  });

  it("is brought as they meet again when that one left first", async () => {
    const { channel, disk, hub, kv, loader, on } = await handedOver();
    await loader.drop();
    disk.isFull = false;
    const again = await edition(channel, "loader", on.source, kv);
    expect(own(again)).toEqual([0]);
    const back = await edition(channel, "hub", on.source, hub.kv);
    await pass(1);
    expect(own(again, back)).toEqual([30, 30]);
  });
});

/** Two editions that come and go over one client, one of them always there. */
function comingAndGoing(on: ReturnType<typeof client>, draw: ReturnType<typeof numbers>) {
  const channel = {};
  const kvs = { hub: memoryKeyValue(), loader: memoryKeyValue() };
  const here = new Map<string, Edition>();
  const come = async (who: "hub" | "loader") =>
    void here.set(who, await edition(channel, who, on.source, kvs[who], signedIn));
  const go = async (who: string, leaving: Edition) => {
    here.delete(who);
    await (draw(3) > 0 ? leaving.leave() : leaving.drop());
  };
  return {
    here: () => [...here.values()],
    come,
    async turn(who: "hub" | "loader") {
      const leaving = here.get(who);
      if (leaving) await go(who, leaving);
      if (!leaving || here.size === 0) await come(who);
    },
    async bothCome() {
      for (const who of ["hub", "loader"] as const) if (!here.has(who)) await come(who);
      return [here.get("hub"), here.get("loader")] as Edition[];
    },
    shown: () => ([...here.values()].find((e) => e.state().held) ?? [...here.values()][0]).engine,
  };
}

/** One history that sees all its client does. */
async function witness(on: ReturnType<typeof client>) {
  const engine = createEngine({
    kv: memoryKeyValue(),
    storage: "memory",
    source: on.source,
    account: signedIn,
    clock: time.clock,
    scheduler: time.scheduler,
  });
  await engine.start();
  return engine;
}

/** What the user does, to the editions and the witness alike. */
function doing(on: ReturnType<typeof client>, engines: () => Engine[]) {
  let [isOpen, isPaused] = [false, false];
  const toggle = () => {
    isOpen = !isOpen;
    return isOpen ? on.play(1) : on.close(1);
  };
  const pause = async () => {
    isPaused = !isPaused;
    for (const engine of engines()) await engine.setPaused(isPaused);
  };
  return {
    isPaused: () => isPaused,
    toggle,
    pause,
    async purge() {
      for (const engine of engines()) await engine.purge();
    },
    resume: async () => void (isPaused && (await pause())),
    close: async () => void (isOpen && (await toggle())),
  };
}

describe("two editions against one history that saw it all", () => {
  it.each([46, 81, 260, 303])("tell of the same time: %i", async (seed) => {
    const draw = numbers(seed * 7919);
    const on = client(seed % 4 > 0);
    const both = comingAndGoing(on, draw);
    const seen = await witness(on);
    const user = doing(on, () => [both.shown(), seen]);
    const turns = [() => both.turn("hub"), () => both.turn("loader")];
    const steps = [user.toggle, user.toggle, ...turns, user.pause, user.pause, user.purge];
    await both.come("loader");
    for (let i = 0; i < 30; i++) {
      await steps[draw(steps.length)]();
      await pass(user.isPaused() ? 1 + draw(16) : 6 + draw(12));
      const here = both.here();
      expect([i, ...areTold(...here)]).toEqual([i, ...here.map(user.isPaused)]);
      expect(Math.max(...own(...here))).toBeLessThanOrEqual(minutes(seen));
    }
    await user.resume();
    await pass(6);
    const [hub, loader] = await both.bothCome();
    await pass(12);
    await user.close();
    await pass(45);
    const shown = minutes(hub.engine);
    await hub.leave();
    expect([shown, minutes(loader.engine)]).toEqual([minutes(seen), minutes(seen)]);
    expect(all(loader.engine).filter((s) => s.account !== ACCOUNT)).toEqual([]);
  });
});
