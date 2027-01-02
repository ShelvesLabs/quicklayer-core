import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CardsTurn, cardsTurn } from "../../src/capture/cards-turn";
import type { LeaseState } from "../../src/capture/lease";
import { createStore } from "../../src/shared/store";

const place = (isConnected = true) => ({ isConnected });

const leaseOf = (state: LeaseState | null = null) =>
  createStore<{ readonly state: LeaseState | null }>({ state });

const mine = (...turns: CardsTurn[]) => turns.map((turn) => turn.state.get().mine);

function two(channel: object = {}) {
  return [cardsTurn(channel, "a", leaseOf()), cardsTurn(channel, "b", leaseOf())] as const;
}

/** Past the time the edition that leads has to come. */
const late = () => vi.advanceTimersByTime(250);

describe("the cards' turn", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("gives the cards to no edition without a place", () => {
    expect(mine(...two())).toEqual([false, false]);
  });

  it.each([
    [0, 1],
    [1, 0],
  ])("gives them to the one that has a place first (%i before %i)", (first, second) => {
    const turns = two();
    turns[first].offer(place());
    turns[second].offer(place());
    expect(turns[first].state.get().mine).toBe(true);
    expect(turns[second].state.get().mine).toBe(false);
  });

  it("keeps them where they are when the one drawing says its place again", () => {
    const [a, b] = two();
    a.offer(place());
    b.offer(place());
    a.offer(place());
    expect(mine(a, b)).toEqual([true, false]);
  });

  it("gives them to the edition with a place while the one holding the capture has none", () => {
    const channel = {};
    const holder = cardsTurn(channel, "a", leaseOf({ held: true }));
    const other = cardsTurn(channel, "b", leaseOf({ held: false, holder: "a" }));
    other.offer(place());
    expect(mine(holder, other)).toEqual([false, true]);
  });

  it("hands them over when the one drawing loses its place for good, or leaves", () => {
    const [a, b] = two();
    a.offer(place());
    b.offer(place());
    a.offer(null);
    expect(mine(a, b)).toEqual([false, true]);
    a.offer(place());
    expect(mine(a, b)).toEqual([false, true]);
    b.leave();
    b.leave();
    expect(mine(a, b)).toEqual([true, false]);
    b.offer(place());
    b.lead(true);
    expect(mine(a, b)).toEqual([true, false]);
  });

  it("gives them to the edition that leads, whichever comes first as the menu opens", () => {
    const [a, b] = two();
    const drawn: boolean[] = [];
    b.state.subscribe(() => drawn.push(b.state.get().mine));
    a.lead(true);
    for (const [first, second] of [
      [a, b],
      [b, a],
    ]) {
      first.offer(place());
      second.offer(place());
      second.offer(place());
      expect(mine(a, b)).toEqual([true, false]);
      b.offer(null);
      a.offer(null);
      late();
      expect(mine(a, b)).toEqual([false, false]);
    }
    expect(drawn).not.toContain(true);
  });

  it("leaves them where they show when the edition that leads comes late, until the menu opens", () => {
    const [a, b] = two();
    b.offer(place());
    a.lead(true);
    expect(mine(a, b)).toEqual([false, true]);
    b.offer(null);
    b.offer(place());
    expect(mine(a, b)).toEqual([false, false]);
    vi.advanceTimersByTime(200);
    b.offer(place());
    expect(mine(a, b)).toEqual([false, false]);
    vi.advanceTimersByTime(50);
    expect(mine(a, b)).toEqual([false, true]);
    a.offer(place());
    b.offer(place());
    expect(mine(a, b)).toEqual([false, true]);
    b.offer(null);
    b.offer(place());
    expect(mine(a, b)).toEqual([true, false]);
  });

  it("holds back for no edition that is not to draw: none leads, it says so no more, or it left", () => {
    const [a, b] = two();
    b.offer(place());
    expect(mine(a, b)).toEqual([false, true]);
    b.offer(null);
    a.lead(true);
    b.offer(place());
    expect(mine(a, b)).toEqual([false, false]);
    a.lead(false);
    expect(mine(a, b)).toEqual([false, true]);
    b.offer(null);
    a.lead(true);
    b.offer(place());
    a.leave();
    a.lead(true);
    expect(mine(a, b)).toEqual([false, true]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("holds back once, whatever an edition does as it hears", () => {
    const [a, b] = two();
    a.lead(true);
    a.offer(place());
    b.offer(place());
    b.state.subscribe(() => b.offer(place()));
    a.offer(null);
    expect(vi.getTimerCount()).toBe(1);
    a.offer(place());
    expect(vi.getTimerCount()).toBe(0);
    late();
    expect(mine(a, b)).toEqual([true, false]);
  });

  it("hands them over at once from an edition that failed, until its place goes", () => {
    const [a, b] = two();
    a.giveUp();
    a.offer(place());
    b.offer(place());
    a.giveUp();
    expect(mine(a, b)).toEqual([false, true]);
    a.offer(place());
    expect(mine(a, b)).toEqual([false, true]);
    a.offer(null);
    b.offer(null);
    a.offer(place());
    b.offer(place());
    expect(mine(a, b)).toEqual([true, false]);
  });

  it("holds back for no edition that leads once its cards failed", () => {
    const [a, b] = two();
    a.lead(true);
    a.offer(place());
    b.offer(place());
    a.giveUp();
    expect(mine(a, b)).toEqual([false, true]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves them where they are with every edition failed, and none tries again", () => {
    const [a, b] = two();
    a.offer(place());
    b.offer(place());
    const turns: boolean[] = [];
    a.state.subscribe(() => turns.push(a.state.get().mine));
    a.giveUp();
    b.giveUp();
    a.giveUp();
    a.offer(place());
    b.offer(place());
    late();
    expect(mine(a, b)).toEqual([false, true]);
    expect(turns).toEqual([false]);
  });

  it("leaves them to the edition that failed when it is the only one", () => {
    const [a, b] = two();
    a.offer(place());
    a.giveUp();
    expect(mine(a, b)).toEqual([true, false]);
  });

  it("tells the others that another edition draws them", () => {
    const [a, b] = two();
    const elsewhere = () => [a, b].map((turn) => turn.state.get().elsewhere);
    expect(elsewhere()).toEqual([false, false]);
    a.offer(place());
    expect(elsewhere()).toEqual([false, true]);
    a.leave();
    expect(elsewhere()).toEqual([false, false]);
    b.offer(place());
    b.leave();
    expect(mine(a, b)).toEqual([false, false]);
  });

  it("passes over a place the client dropped", () => {
    const [a, b] = two();
    const left = { isConnected: true };
    a.offer(left);
    left.isConnected = false;
    b.offer(place());
    expect(mine(a, b)).toEqual([false, true]);
  });

  it("counts a place not in the page yet when there is no other", () => {
    const [a, b] = two();
    a.offer(place(false));
    expect(mine(a, b)).toEqual([true, false]);
  });

  it("never has two drawing, not even for a moment", () => {
    const [a, b] = two();
    const seen = new Set<number>();
    const look = () => void seen.add(mine(a, b).filter(Boolean).length);
    a.state.subscribe(look);
    b.state.subscribe(look);
    a.offer(place());
    b.offer(place());
    a.offer(null);
    late();
    a.offer(place());
    b.leave();
    expect(seen).toEqual(new Set([0, 1]));
  });

  it("takes the seat of an earlier copy of the same edition", () => {
    const channel = {};
    const earlier = cardsTurn(channel, "a", leaseOf());
    earlier.offer(place());
    const again = cardsTurn(channel, "a", leaseOf());
    const other = cardsTurn(channel, "b", leaseOf());
    expect(mine(earlier, again)).toEqual([false, false]);
    other.offer(place());
    late();
    expect(mine(earlier, again, other)).toEqual([false, false, true]);
    earlier.leave();
    expect(mine(other)).toEqual([true]);
  });

  it("leaves them to an edition that holds the capture and is not in the turn", () => {
    const lease = leaseOf({ held: false, holder: "older" });
    const turn = cardsTurn({}, "a", lease);
    turn.offer(place());
    expect(turn.state.get()).toEqual({ mine: false, elsewhere: true });
    lease.set({ state: { held: false, holder: null } });
    expect(mine(turn)).toEqual([true]);
  });

  it("is shared by two copies of the package, one failing to hear", async () => {
    const channel = {};
    vi.resetModules();
    const copy = await import("../../src/capture/cards-turn");
    expect(copy.cardsTurn).not.toBe(cardsTurn);
    const a = cardsTurn(channel, "a", leaseOf());
    const b = copy.cardsTurn(channel, "b", leaseOf());
    a.offer(place());
    a.state.subscribe(() => {
      throw new Error("no");
    });
    a.offer(null);
    b.offer(place());
    late();
    expect(mine(a, b)).toEqual([false, true]);
  });
});
