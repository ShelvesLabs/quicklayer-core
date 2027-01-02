import { act, type ReactElement, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CardsSideArea,
  type CardsSidePort,
  createCardsSide,
  OverlayCards,
  useInCardsSide,
} from "../../src/presentation/index";
import { useSideArrival } from "../../src/presentation/cards-side";
import { mount } from "./render";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const Cards = () => <p>{useInCardsSide() ? "at the side" : "apart"}</p>;

/** Cards that come once their space is known. */
function Measured() {
  const arrived = useSideArrival();
  const [drawn, setDrawn] = useState(false);
  useEffect(() => void setTimeout(() => setDrawn(true), 50), []);
  useEffect(() => {
    if (drawn) arrived?.();
  }, [drawn, arrived]);
  return drawn && <button type="button">card</button>;
}

/** A side that draws only while it is open. */
function standInSide() {
  let area: CardsSideArea | null = null;
  let root: Root | undefined;
  let isOpen = false;
  const sync = () => {
    root?.unmount();
    root = area && isOpen ? createRoot(area.element) : undefined;
    root?.render(area?.node);
  };
  const port: CardsSidePort = {
    draw: vi.fn((next: CardsSideArea | null) => {
      area = next;
      queueMicrotask(sync);
    }),
    enter: () => isOpen,
    back: () => isOpen,
  };
  const open = (next: boolean) =>
    act(async () => {
      isOpen = next;
      sync();
    });
  return { port, open };
}

const pass = (ms: number) => act(async () => vi.advanceTimersByTime(ms));

function placed(port?: CardsSidePort) {
  const side = createCardsSide(port);
  const cards: ReactElement = <Cards />;
  return { side, show: () => mount(<side.Place cards={cards} apart={cards} />) };
}

describe("the cards at the side of the Quick Access", () => {
  it("are drawn apart at once without a side, with no element of its own", async () => {
    const { side, show } = placed();
    const { container, unmount } = await show();
    expect(container.innerHTML).toBe("<p>apart</p>");
    expect([side.leave(), side.state.get().joined]).toEqual([false, false]);
    await unmount();
  });

  it("are drawn once, at the side, where it takes them", async () => {
    const { port, open } = standInSide();
    const { side, show } = placed(port);
    await open(true);
    const { container, unmount } = await show();
    await pass(1_000);
    expect(container.textContent).toBe("at the side");
    expect([side.leave(), side.state.get().joined]).toEqual([true, true]);
    await unmount();
    expect(port.draw).toHaveBeenLastCalledWith(null);
    expect(side.state.get().joined).toBe(false);
  });

  it("are drawn apart while the side is late, and move to it when it comes", async () => {
    const { port, open } = standInSide();
    const { container, unmount } = await placed(port).show();
    expect(container.textContent).toBe("");
    await pass(1_000);
    expect(container.textContent).toBe("apart");
    await open(true);
    expect(container.textContent).toBe("at the side");
    await open(false);
    expect(container.textContent).toBe("");
    await pass(1_000);
    expect(container.textContent).toBe("apart");
    await unmount();
  });

  const pressMenu = (heard: ReadonlySet<() => void>) => {
    for (const listener of heard) listener();
  };

  const TAKEN = { enters: true, isHeld: true, isLost: false, isUsed: false, goes: false };

  /** The cards drawn apart as the side comes, then the ones at the side. */
  async function taken(given: Partial<typeof TAKEN>) {
    const focus = { ...TAKEN, ...given };
    const { port, open } = standInSide();
    const enter = vi.fn(() => focus.enters);
    const giveBack = vi.fn();
    const heard = new Set<() => void>();
    const side = createCardsSide({ ...port, enter });
    const apart = {
      isHeld: () => focus.isHeld,
      isLost: () => focus.isLost,
      giveBack,
      onMenuUsed(listener: () => void) {
        heard.add(listener);
        return () => void heard.delete(listener);
      },
    };
    const { unmount } = await mount(
      <side.Place cards={<Measured />} apart={<Measured />} focus={apart} />,
    );
    await pass(1_000);
    await open(true);
    expect(enter).not.toHaveBeenCalled();
    if (focus.isUsed) pressMenu(heard);
    if (focus.goes) await open(false);
    await pass(50);
    expect(heard.size).toBe(0);
    await unmount();
    return [enter.mock.calls.length, giveBack.mock.calls.length];
  }

  it("take the focus with them as the side comes, or give it back to the menu", async () => {
    expect(await taken({})).toEqual([1, 0]);
    expect(await taken({ enters: false })).toEqual([1, 1]);
  });

  it("take the focus once QuickLayer's own cards are drawn there", async () => {
    const { port, open } = standInSide();
    const enter = vi.fn(() => true);
    const side = createCardsSide({ ...port, enter });
    const apart = {
      isHeld: () => true,
      isLost: () => false,
      giveBack: () => {},
      onMenuUsed: () => () => {},
    };
    const card = {
      kind: "context",
      type: "recent",
      appId: 1,
      name: "G1",
      score: 0.9,
      confidence: "high",
      evidence: [],
    } as const;
    const result = { cards: [card], considered: 1, suppressed: 0 };
    const cards = <OverlayCards result={result} layout="compact" />;
    const { unmount } = await mount(<side.Place cards={cards} apart={cards} focus={apart} />);
    await pass(1_000);
    expect(enter).not.toHaveBeenCalled();
    await open(true);
    await pass(50);
    expect(enter).toHaveBeenCalledOnce();
    await unmount();
  });

  it("leave alone a focus that is not theirs, or went to the menu before they came", async () => {
    expect(await taken({ isHeld: false })).toEqual([0, 0]);
    expect(await taken({ isUsed: true })).toEqual([0, 0]);
  });

  it("give a focus that is nowhere to the menu, after a press or as they go too soon", async () => {
    expect(await taken({ isUsed: true, isLost: true })).toEqual([0, 1]);
    expect(await taken({ goes: true, isLost: true })).toEqual([0, 1]);
    expect(await taken({ goes: true })).toEqual([0, 0]);
  });

  it("are drawn apart at once after a side that did not come", async () => {
    const { port } = standInSide();
    const { show } = placed(port);
    const first = await show();
    await pass(1_000);
    await first.unmount();
    const next = await show();
    expect(next.container.textContent).toBe("apart");
    await next.unmount();
  });
});
