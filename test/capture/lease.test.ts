import { describe, expect, it, vi } from "vitest";
import { type LeaseState, leasedSource, sharedLease } from "../../src/capture/lease";
import type { CaptureSource } from "../../src/engine/engine";

function countingSource(available = true) {
  const running = { count: 0 };
  const source: CaptureSource = {
    id: "test",
    start: () => {
      if (!available) return null;
      running.count++;
      return { stop: () => void running.count-- };
    },
  };
  return { source, running };
}

describe("the capture lease", () => {
  it("lets the first edition hold it and hands it to the next when it leaves", () => {
    const channel = {};
    const first: LeaseState[] = [];
    const second: LeaseState[] = [];
    const held = sharedLease(channel).acquire("first", (state) => first.push(state));
    const waiting = sharedLease(channel).acquire("second", (state) => second.push(state));
    expect(first).toEqual([{ held: true }]);
    expect(second).toEqual([{ held: false, holder: "first" }]);
    held.release();
    held.release();
    expect(second.at(-1)).toEqual({ held: true });
    waiting.release();
    expect(first).toHaveLength(1);
  });

  it("is shared by two copies of the package on one channel", async () => {
    const channel = {};
    vi.resetModules();
    const other = await import("../../src/capture/lease");
    expect(other.sharedLease).not.toBe(sharedLease);
    sharedLease(channel).acquire("one", () => {});
    const told = vi.fn();
    other.sharedLease(channel).acquire("two", told);
    expect(told).toHaveBeenCalledWith({ held: false, holder: "one" });
  });

  it("tells everyone when nobody is left holding it", () => {
    const channel = {};
    const held = sharedLease(channel).acquire("first", () => {});
    const told = vi.fn();
    const waiting = sharedLease(channel).acquire("second", told);
    waiting.release();
    held.release();
    expect(told).toHaveBeenCalledTimes(1);
    const late = vi.fn();
    sharedLease(channel).acquire("third", late);
    expect(late).toHaveBeenCalledWith({ held: true });
  });

  it("gives a reloaded edition the place its earlier copy held", () => {
    const channel = {};
    sharedLease(channel).acquire("hub", () => {});
    const other = vi.fn();
    sharedLease(channel).acquire("loader", other);
    const reloaded = vi.fn();
    sharedLease(channel).acquire("hub", reloaded);
    expect(reloaded).toHaveBeenCalledWith({ held: true });
    expect(other).toHaveBeenLastCalledWith({ held: false, holder: "hub" });
    expect(other).toHaveBeenCalledTimes(2);
  });

  it("keeps the line in place when a waiting edition reloads", () => {
    const channel = {};
    const holder = vi.fn();
    sharedLease(channel).acquire("hub", holder);
    sharedLease(channel).acquire("loader", () => {});
    const reloaded = vi.fn();
    sharedLease(channel).acquire("loader", reloaded);
    expect(reloaded).toHaveBeenCalledWith({ held: false, holder: "hub" });
    expect(holder).toHaveBeenCalledTimes(1);
  });

  it("ignores the release of a copy a reload replaced", () => {
    const channel = {};
    const stale = sharedLease(channel).acquire("hub", () => {});
    const fresh = vi.fn();
    sharedLease(channel).acquire("hub", fresh);
    const other = vi.fn();
    sharedLease(channel).acquire("loader", other);
    stale.release();
    expect(other).toHaveBeenLastCalledWith({ held: false, holder: "hub" });
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it("goes to the one that leads, after the one that held it stopped", () => {
    const lease = sharedLease({});
    const heard: string[] = [];
    const hear = (owner: string) => (state: LeaseState) =>
      heard.push(`${owner} ${state.held ? "holds" : "stops"}`);
    lease.acquire("first", hear("first"));
    heard.length = 0;
    lease.acquire("leads", hear("leads"), { leads: true });
    expect(heard.slice(-3)).toEqual(["first stops", "leads holds", "first stops"]);
  });

  it("goes to the one that leads before those that came earlier, when the holder leaves", () => {
    const lease = sharedLease({});
    const states = new Map<string, LeaseState>();
    const hear = (owner: string) => (state: LeaseState) => states.set(owner, state);
    const holder = lease.acquire("first", hear("first"), { isBusy: () => true });
    lease.acquire("second", hear("second"));
    lease.acquire("leads", hear("leads"), { leads: true });
    expect(states.get("leads")?.held).toBe(false);
    holder.release();
    expect([states.get("leads")?.held, states.get("second")?.held]).toEqual([true, false]);
  });

  it("keeps each account's channel apart", () => {
    const one = vi.fn();
    const two = vi.fn();
    sharedLease({}).acquire("hub", one);
    sharedLease({}).acquire("loader", two);
    expect(one).toHaveBeenCalledWith({ held: true });
    expect(two).toHaveBeenCalledWith({ held: true });
  });

  it("keeps telling the others when one edition's listener throws", () => {
    const channel = {};
    const held = sharedLease(channel).acquire("first", () => {});
    sharedLease(channel).acquire("broken", (state) => {
      if (state.held) throw new Error("listener");
    });
    const third = vi.fn();
    sharedLease(channel).acquire("third", third);
    held.release();
    expect(third).toHaveBeenLastCalledWith({ held: false, holder: "broken" });
  });
});

describe("a leased source", () => {
  it("captures only while it holds the lease, and takes over when the holder stops", () => {
    const channel = {};
    const a = countingSource();
    const b = countingSource();
    const toldB = vi.fn();
    const first = leasedSource(a.source, sharedLease(channel), "a").start(vi.fn());
    const second = leasedSource(b.source, sharedLease(channel), "b", toldB).start(vi.fn());
    expect([a.running.count, b.running.count]).toEqual([1, 0]);
    expect(toldB).toHaveBeenLastCalledWith({ held: false, holder: "a" });
    first?.stop();
    expect([a.running.count, b.running.count]).toEqual([0, 1]);
    second?.stop();
    second?.stop();
    expect(b.running.count).toBe(0);
  });

  it("keeps capturing when the edition that left asks again", () => {
    const channel = {};
    const a = countingSource();
    const first = sharedLease(channel).acquire("hub", () => {});
    leasedSource(a.source, sharedLease(channel), "loader").start(vi.fn());
    first.release();
    expect(a.running.count).toBe(1);
    sharedLease(channel).acquire("hub", () => {});
    expect(a.running.count).toBe(1);
  });

  it("passes the lease on when its turn comes and the platform cannot feed it", () => {
    const channel = {};
    const a = countingSource();
    const b = countingSource(false);
    const c = countingSource();
    const toldB = vi.fn();
    const start = (owner: string, { source }: typeof a, told = vi.fn()) =>
      leasedSource(source, sharedLease(channel), owner, told).start(vi.fn());
    const capturing = () => [a, b, c].map(({ running }) => running.count);
    const first = start("a", a);
    const second = start("b", b, toldB);
    const third = start("c", c);
    expect(capturing()).toEqual([1, 0, 0]);

    first?.stop();
    expect(capturing()).toEqual([0, 0, 1]);
    expect(toldB).toHaveBeenLastCalledWith({ held: false, holder: null });

    third?.stop();
    expect(capturing()).toEqual([0, 0, 0]);
    const next = vi.fn();
    sharedLease(channel).acquire("d", next);
    expect(next).toHaveBeenCalledWith({ held: true });
    second?.stop();
    expect(next).toHaveBeenCalledOnce();
  });

  it("is unavailable when the platform cannot feed it, and leaves the lease to the next", () => {
    const channel = {};
    expect(
      leasedSource(countingSource(false).source, sharedLease(channel), "a").start(vi.fn()),
    ).toBeNull();
    const next = vi.fn();
    sharedLease(channel).acquire("b", next);
    expect(next).toHaveBeenCalledWith({ held: true });
  });
});
