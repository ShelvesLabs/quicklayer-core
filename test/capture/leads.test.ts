import { beforeEach, describe, expect, it } from "vitest";
import { isInUse } from "../../src/capture/lease";
import type { CaptureSource } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import { MINUTE } from "../../src/shared/time";
import { client, edition, held, newTime, pass, played, sessions } from "./editions";

beforeEach(newTime);

describe("an edition that leads", () => {
  it("takes the capture as it comes, with what the other recorded", async () => {
    const channel = {};
    const on = client(true);
    const loader = await edition(channel, "loader", on.source);
    await played(on, 1, 30);
    await pass(10);
    const hub = await edition(channel, "hub", on.source);
    expect([held(loader, hub), on.recording()]).toEqual([[false, true], 1]);
    expect([loader, hub].map((e) => isInUse(e.state()))).toEqual([false, true]);
    await pass(5);
    await played(on, 2, 20);
    const all = [
      [1, 30],
      [2, 20],
    ];
    expect([sessions(hub), sessions(loader)]).toEqual([all, all]);
    await hub.leave();
    expect([held(loader), on.recording()]).toEqual([[true], 1]);
    await pass(5);
    await played(on, 3, 10);
    expect(sessions(loader)).toEqual([...all, [3, 10]]);
  });

  it("brings what the other recorded before they met, also when it came first", async () => {
    const on = client(true);
    const loader = await edition({}, "loader", on.source);
    await played(on, 1, 30);
    await loader.leave();
    const channel = {};
    const hub = await edition(channel, "hub", on.source);
    const again = await edition(channel, "loader", on.source, loader.kv);
    expect([sessions(hub), held(again, hub)]).toEqual([[[1, 30]], [false, true]]);
  });

  it("takes the capture once the game open closes, and may not open again in its session", async () => {
    const channel = {};
    const on = client(true);
    const loader = await edition(channel, "loader", on.source);
    await on.play(1);
    await pass(20);
    const hub = await edition(channel, "hub", on.source);
    expect([held(loader, hub), isInUse(loader.state()), isInUse(hub.state())]).toEqual([
      [true, false],
      false,
      true,
    ]);
    await pass(20);
    await on.close(1);
    await pass(1);
    await on.play(1);
    await pass(20);
    await on.close(1);
    await pass(9);
    expect(held(loader, hub)).toEqual([true, false]);
    await pass(1);
    expect([held(loader, hub), on.recording()]).toEqual([[false, true], 1]);
    expect(sessions(hub)).toEqual([[1, 60]]);
    expect(sessions(loader)).toEqual([[1, 60]]);
  });

  it("lets a game closed a moment ago open again in its session, when it comes meanwhile", async () => {
    const channel = {};
    const on = client(true);
    const loader = await edition(channel, "loader", on.source);
    await played(on, 1, 30);
    await pass(1);
    const hub = await edition(channel, "hub", on.source);
    expect(held(loader, hub)).toEqual([true, false]);
    await pass(9);
    expect(held(loader, hub)).toEqual([false, true]);
  });

  it("leaves a game it was recording to the other, once in each history", async () => {
    const channel = {};
    const on = client(true);
    const loader = await edition(channel, "loader", on.source);
    const hub = await edition(channel, "hub", on.source);
    await on.play(1);
    await pass(30);
    await hub.leave();
    expect(held(loader)).toEqual([true]);
    await pass(30);
    const again = await edition(channel, "hub", on.source, hub.kv);
    expect(held(loader, again)).toEqual([true, false]);
    await on.close(1);
    await pass(10);
    expect(held(loader, again)).toEqual([false, true]);
    expect([loader.kept(), again.kept()]).toEqual([[[1, 60]], [[1, 60]]]);
  });

  it("loses no time of a game the client gives no start of", async () => {
    const channel = {};
    const on = client(false);
    const loader = await edition(channel, "loader", on.source);
    const hub = await edition(channel, "hub", on.source);
    await on.play(1);
    await pass(30);
    await hub.leave();
    await pass(25);
    await on.close(1);
    const parts = [
      [1, 30],
      [1, 25],
    ];
    expect(sessions(loader)).toEqual(parts);
    await pass(10);
    const again = await edition(channel, "hub", on.source, hub.kv);
    expect(sessions(again)).toEqual(parts);
  });

  it("leaves the capture where it is when it cannot record", async () => {
    const channel = {};
    const on = client(true);
    const loader = await edition(channel, "loader", on.source);
    await edition(channel, "hub", { id: "none", start: () => null });
    expect([held(loader), isInUse(loader.state()), on.recording()]).toEqual([[true], true, 1]);
  });

  it("gives it back when it stops being able to record later", async () => {
    const channel = {};
    const on = client(true);
    let fails = false;
    const source: CaptureSource = {
      id: "hub",
      start: (sink) => (fails ? null : on.source.start(sink)),
    };
    const loader = await edition(channel, "loader", on.source);
    await on.play(1);
    const hub = await edition(channel, "hub", source);
    fails = true;
    await on.close(1);
    await pass(10);
    expect([held(loader, hub), on.recording()]).toEqual([[true, false], 1]);
    expect(isInUse(loader.state())).toBe(true);
  });

  it("paused, lets no other record, and goes on when resumed, also after a restart", async () => {
    const channel = {};
    const on = client(true);
    const loader = await edition(channel, "loader", on.source);
    const hub = await edition(channel, "hub", on.source);
    await hub.engine.setPaused(true);
    expect([held(loader, hub), on.recording()]).toEqual([[false, true], 0]);
    await played(on, 1, 30);
    await hub.leave();
    expect([held(loader), on.recording()]).toEqual([[true], 0]);
    await played(on, 1, 30);
    const again = await edition(channel, "hub", on.source, hub.kv);
    expect([held(loader, again), on.recording()]).toEqual([[false, true], 0]);
    await again.engine.setPaused(false);
    expect([held(loader, again), on.recording()]).toEqual([[false, true], 1]);
    await played(on, 2, 30);
    expect([sessions(loader), sessions(again)]).toEqual([[[2, 30]], [[2, 30]]]);
  });

  it("deletes the other's history with its own, and what was deleted never comes back", async () => {
    const channel = {};
    const on = client(true);
    const loader = await edition(channel, "loader", on.source);
    await played(on, 1, 30);
    await pass(10);
    await loader.leave();
    const old = loader.kv.dump();
    const second = await edition(channel, "loader", on.source, loader.kv);
    const hub = await edition(channel, "hub", on.source);
    expect(sessions(hub)).toEqual([[1, 30]]);
    expect(await hub.engine.purge()).toBe(true);
    await second.leave();
    await hub.leave();
    const alone = await edition({}, "loader", on.source, second.kv);
    expect(sessions(alone)).toEqual([]);

    const met = {};
    await edition(met, "loader", on.source, memoryKeyValue(old));
    expect(sessions(await edition(met, "hub", on.source, hub.kv))).toEqual([]);
  });

  it("brings the notes and what the user changed, and keeps no restore point for it", async () => {
    const channel = {};
    const on = client(true);
    const loader = await edition(channel, "loader", on.source);
    await played(on, 1, 30);
    await pass(10);
    await loader.engine.setNote({ appId: 1 }, "first boss");
    const [session] = loader.engine.historyView()?.view.sessions ?? [];
    await loader.engine.correct(session.id, 10 * MINUTE);
    const hub = await edition(channel, "hub", on.source);
    expect(hub.engine.historyView()?.view.notes?.games[0]?.text).toBe("first boss");
    expect(sessions(hub)).toEqual([[1, 10]]);
  });

  it("brings a note written while it was away, with no play since", async () => {
    const channel = {};
    const on = client(true);
    const loader = await edition(channel, "loader", on.source);
    const hub = await edition(channel, "hub", on.source);
    await played(on, 1, 30);
    await pass(10);
    await hub.leave();
    await loader.engine.setNote({ appId: 1 }, "second boss");
    const again = await edition(channel, "hub", on.source, hub.kv);
    expect(again.engine.historyView()?.view.notes?.games[0]?.text).toBe("second boss");
    expect(sessions(again)).toEqual([[1, 30]]);
  });

  it("leaves the capture to an edition older than it until that one leaves", async () => {
    const channel = {};
    const line: object[] = [{ owner: "older", listener: () => undefined }];
    Object.defineProperty(channel, Symbol.for("quicklayer.capture-lease.v1"), { value: { line } });
    const hub = await edition(channel, "hub", client(true).source);
    expect(hub.state()).toEqual({ held: false, holder: "older" });
    expect(isInUse(hub.state())).toBe(false);
  });
});
