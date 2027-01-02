import { JSDOM } from "jsdom";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OverlayCardsProps, QuickAccessRoom } from "../../src/presentation/index";
import { drawCards, EVERY_MODE, MODES, RESULT } from "./draw-cards";
import { click, key } from "./render";

type Answer = Awaited<ReturnType<QuickAccessRoom["fold"]>>;
type View = Awaited<ReturnType<typeof drawCards>>;

const OK: Answer = { ok: true };
const NOT_READY: Answer = { ok: false, reason: "not-ready" };

const createQuickAccess = (answer: () => Answer | Promise<Answer> = () => OK) => {
  const calls: string[] = [];
  let end = () => {};
  return {
    calls,
    endFold: () => act(async () => end()),
    fold: vi.fn(async (onUnfold: () => void) => {
      calls.push("fold");
      end = onUnfold;
      return answer();
    }),
    unfold: vi.fn(() => void calls.push("unfold")),
  };
};

const blurred = ({ defaultView }: Document) =>
  new (defaultView ?? window).CustomEvent("vgp_onblur", { bubbles: true });
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const withTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

afterEach(() => vi.useRealTimers());

describe.each(EVERY_MODE)("the Quick Access menu beside the %s", (mode) => {
  it("folds before the column opens, and once until it closes", async () => {
    let answer = (_: Answer) => {};
    const quickAccess = createQuickAccess(() => new Promise((done) => (answer = done)));
    const view = await drawCards(mode, { quickAccess });
    await click(view.card(1));
    expect(view.column()).toBeNull();
    await act(async () => answer(OK));
    expect(view.column()?.contains(document.activeElement)).toBe(true);
    await click(view.card(0));
    expect(quickAccess.calls).toEqual(["fold"]);
    await key(document.activeElement, "Escape");
    expect(document.activeElement).toBe(view.card(0));
    expect(quickAccess.calls).toEqual(["fold", "unfold"]);
    await view.unmount();
    expect(quickAccess.calls).toHaveLength(2);
  });

  it("closes the column as it takes its room back, and folds again", async () => {
    const quickAccess = createQuickAccess();
    const view = await drawCards(mode, { quickAccess });
    for (const at of [1, 2]) {
      await click(view.card(at));
      expect(view.column()).not.toBeNull();
      await quickAccess.endFold();
      expect(view.column()).toBeNull();
    }
    expect(quickAccess.calls).toEqual(["fold", "fold"]);
    await view.unmount();
  });

  it("unfolds as the cards go, turn quiet or change their layout", async () => {
    const ends: ((view: View) => Promise<unknown>)[] = [
      (view) => view.draw({ degraded: "paused" }),
      (view) => view.draw({}, mode === "stack" ? "list" : "stack"),
      (view) => view.draw({ result: { ...RESULT, cards: [] } }),
      (view) => view.draw({ actions: undefined }),
      (view) => view.draw({ play: undefined }),
      (view) => view.unmount(),
    ];
    for (const end of ends) {
      let answer = (_: Answer) => {};
      for (const isOpen of [true, false]) {
        const quickAccess = createQuickAccess(() => new Promise((done) => (answer = done)));
        const view = await drawCards(mode, { quickAccess });
        await click(view.card(1));
        if (isOpen) await act(async () => answer(OK));
        await end(view);
        await act(async () => answer(OK));
        expect(view.column()).toBeNull();
        expect(quickAccess.calls).toEqual(["fold", "unfold"]);
        await view.unmount();
      }
    }
  });
});

describe("a menu that does not fold", () => {
  it.each(MODES)("has the column over the cards of the %s", async (mode) => {
    for (const reason of ["wide", "no-focus", "taken"]) {
      const quickAccess = createQuickAccess(() => ({ ok: false, reason }));
      const onError = vi.fn();
      const view = await drawCards(mode, { quickAccess, onError });
      await click(view.card(1));
      expect(view.findBack()).toBeDefined();
      expect(onError).not.toHaveBeenCalled();
      expect(quickAccess.fold).toHaveBeenCalledOnce();
      await view.unmount();
    }
  });

  it.each(EVERY_MODE)(
    "closes the column over the %s once the focus leaves the cards",
    async (mode) => {
      const other = document.createElement("button");
      document.body.append(other);
      const leaveBy = {
        document: () => other.focus(),
        client: () =>
          document.activeElement?.dispatchEvent(new CustomEvent("vgp_onblur", { bubbles: true })),
      };
      for (const leave of Object.values(leaveBy)) {
        withTimers();
        const quickAccess = createQuickAccess(() => ({ ok: false, reason: "taken" }));
        const view = await drawCards(mode, { quickAccess });
        await click(view.card(1));
        await wait(1_000);
        expect(view.column()?.contains(document.activeElement)).toBe(true);
        await act(async () => void leave());
        await wait(1_000);
        expect(view.column()).toBeNull();
        await view.unmount();
        vi.useRealTimers();
      }
      other.remove();
    },
  );

  describe.each(EVERY_MODE)("over the %s in a window of their own", (mode) => {
    const openInOwnWindow = async () => {
      withTimers();
      const page: Document = new JSDOM("").window.document;
      const tab = document.body.appendChild(document.createElement("button"));
      const quickAccess = createQuickAccess(() => ({ ok: false, reason: "taken" }));
      const moveTo = vi.fn(() => false);
      const view = await drawCards(mode, { quickAccess }, { focus: { moveTo } }, page);
      view.card(1)?.focus();
      await click(view.card(1));
      await wait(1_000);
      expect(view.column()?.contains(page.activeElement)).toBe(true);
      const cameBack = vi.fn();
      const layer = view.root()?.parentElement;
      layer?.addEventListener("focusin", cameBack);
      moveTo.mockClear();
      const end = async () => {
        await view.unmount();
        expect(page.body.childElementCount).toBe(0);
        tab.remove();
      };
      return { cameBack, end, moveTo, page, tab, view };
    };

    it.each([false, true])(
      "leaves the focus on the tab it went to, the cards' window left without one: %s",
      async (isCleared) => {
        const { cameBack, end, moveTo, page, tab, view } = await openInOwnWindow();
        await act(async () => {
          tab.focus();
          const held = page.activeElement as HTMLElement;
          if (isCleared)
            held.addEventListener("vgp_onblur", () => queueMicrotask(() => held.blur()));
          held.dispatchEvent(blurred(page));
        });
        expect(view.column()?.contains(page.activeElement)).toBe(!isCleared);
        await wait(1_000);
        expect(view.column()).toBeNull();
        expect([cameBack.mock.calls, moveTo.mock.calls]).toEqual([[], []]);
        expect(document.activeElement).toBe(tab);
        await click(view.card(2));
        await wait(1_000);
        expect(view.column()?.contains(page.activeElement)).toBe(true);
        await end();
      },
    );

    it("gives the focus back to its card on B", async () => {
      const { end, page, view } = await openInOwnWindow();
      await key(page.activeElement, "Escape");
      expect(view.column()).toBeNull();
      expect(page.activeElement).toBe(view.card(1));
      await end();
    });

    it("keeps the column as the window loses the system's focus", async () => {
      const { end, page, view } = await openInOwnWindow();
      await act(async () => (page.activeElement as HTMLElement).blur());
      await wait(1_000);
      expect(view.column()).not.toBeNull();
      await end();
    });
  });

  it("keeps the column as the focus moves inside it", async () => {
    withTimers();
    const quickAccess = createQuickAccess(() => ({ ok: false, reason: "taken" }));
    const view = await drawCards("stack", { quickAccess });
    await click(view.card(1));
    await act(async () => view.inside()[2]?.focus());
    await wait(1_000);
    expect(view.column()?.contains(document.activeElement)).toBe(true);
    await view.unmount();
  });

  it.each(EVERY_MODE)("leaves the %s as it is once the user took the menu back", async (mode) => {
    for (const reason of ["ended", "closed"]) {
      const quickAccess = createQuickAccess(() => ({ ok: false, reason }));
      const view = await drawCards(mode, { quickAccess });
      view.card(2)?.focus();
      await click(view.card(1));
      expect(view.column()).toBeNull();
      expect(document.activeElement).toBe(view.card(2));
      await click(view.card(1));
      expect(quickAccess.fold).toHaveBeenCalledTimes(2);
      await view.unmount();
    }
  });

  it("is told to the edition when it fails", async () => {
    const failure = new Error("fold");
    const quickAccess = createQuickAccess(() => Promise.reject(failure));
    const onError = vi.fn();
    const view = await drawCards("stack", { quickAccess, onError });
    await click(view.card(1));
    expect(view.findBack()).toBeDefined();
    expect(onError.mock.calls).toEqual([[failure]]);
    await view.unmount();
    expect(quickAccess.calls).toEqual(["fold", "unfold"]);
  });

  it("is asked again while it is not ready", async () => {
    withTimers();
    const answers = [NOT_READY, OK];
    const quickAccess = createQuickAccess(() => answers.shift() ?? OK);
    const view = await drawCards("stack", { quickAccess });
    await click(view.card(1));
    expect(view.column()).toBeNull();
    await wait(300);
    expect(view.column()).not.toBeNull();
    expect(view.findBack()).toBeUndefined();
    await view.unmount();
  });

  it.each([
    ["never gets ready", () => NOT_READY],
    ["never answers", () => new Promise<Answer>(() => {})],
  ])("is given up on when it %s", async (_, answer) => {
    withTimers();
    const quickAccess = createQuickAccess(answer);
    const view = await drawCards("stack", { quickAccess });
    await click(view.card(1));
    await wait(1_600);
    expect(view.findBack()).toBeDefined();
    expect(quickAccess.calls.at(-1)).toBe("unfold");
    const asked = quickAccess.calls.length;
    await click(view.card(2));
    await wait(1_000);
    expect(quickAccess.calls).toHaveLength(asked);
    await view.unmount();
  });
});

describe("a card pressed while the menu folds", () => {
  const openCards = async () => {
    const answers: ((answer: Answer) => void)[] = [];
    const quickAccess = createQuickAccess(() => new Promise((done) => void answers.push(done)));
    const view = await drawCards("stack", { quickAccess });
    return { answers, quickAccess, view };
  };

  it("is the one that opens", async () => {
    const { answers, quickAccess, view } = await openCards();
    await click(view.card(1));
    await click(view.card(2));
    await act(async () => answers[0]?.(OK));
    expect(view.inside()[0]?.textContent).toContain("G3");
    expect(quickAccess.calls).toEqual(["fold"]);
    await view.unmount();
  });

  it("waits for its own fold once the user left the cards", async () => {
    const { answers, quickAccess, view } = await openCards();
    await click(view.card(1));
    await key(view.card(1), "Escape");
    await click(view.card(1));
    expect(quickAccess.calls).toEqual(["fold", "unfold"]);
    await act(async () => answers[0]?.({ ok: false, reason: "ended" }));
    expect(view.column()).toBeNull();
    await act(async () => answers[1]?.(OK));
    expect(view.column()).not.toBeNull();
    expect(quickAccess.calls).toEqual(["fold", "unfold", "fold"]);
    await view.unmount();
  });
});

describe("the focus moved to another card while the menu folds", () => {
  const press = async (view: View) => {
    view.card(1)?.focus();
    await click(view.card(1));
    await act(async () => view.card(2)?.focus());
  };

  it.each<Answer>([OK, { ok: false, reason: "no-focus" }])(
    "stays there, and nothing opens (%o)",
    async (said) => {
      let answer = (_: Answer) => {};
      const quickAccess = createQuickAccess(() => new Promise((done) => (answer = done)));
      const view = await drawCards("stack", { quickAccess });
      await press(view);
      await act(async () => answer(said));
      expect(view.column()).toBeNull();
      expect(document.activeElement).toBe(view.card(2));
      expect(quickAccess.calls).toEqual(["fold", "unfold"]);
      await click(view.card(2));
      await act(async () => answer(OK));
      expect(view.column()).not.toBeNull();
      await view.unmount();
    },
  );

  it("ends the asking", async () => {
    withTimers();
    const quickAccess = createQuickAccess(() => NOT_READY);
    const view = await drawCards("stack", { quickAccess });
    await press(view);
    await wait(1_600);
    expect(quickAccess.fold).toHaveBeenCalledOnce();
    expect(view.column()).toBeNull();
    await view.unmount();
  });
});

describe("the width of the cards while the menu is folded", () => {
  const widthOf = (view: View) =>
    view
      .root()
      ?.querySelector<HTMLElement>(".sh-card-layer__cards")
      ?.style.getPropertyValue("--sh-layer-cards-width");

  it("is the one before it folds, until it has slid back", async () => {
    withTimers();
    let width = 505;
    const size = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(() => width);
    const quickAccess = createQuickAccess(() => {
      width = 800;
      return OK;
    });
    const view = await drawCards("panel", { quickAccess });
    expect(widthOf(view)).toBe("");
    await click(view.card(1));
    expect(widthOf(view)).toBe("505px");
    await key(document.activeElement, "Escape");
    await click(view.card(1));
    expect(widthOf(view)).toBe("505px");
    await key(document.activeElement, "Escape");
    await wait(2_100);
    expect(widthOf(view)).toBe("");
    await view.unmount();
    size.mockRestore();
  });
});

describe("touch on the cards", () => {
  const touchAt = async (target: Element | undefined, name: string, y: number) => {
    const at = { identifier: 1, clientX: 20, clientY: y };
    const touches = name === "touchend" ? [] : [at];
    const event = Object.assign(new Event(name, { bubbles: true, cancelable: true }), {
      changedTouches: [at],
      touches,
    });
    await act(async () => void target?.dispatchEvent(event));
    return event.defaultPrevented;
  };
  const quickAccess = createQuickAccess();
  const drawn = (props: Partial<OverlayCardsProps> = {}) =>
    drawCards("panel", { quickAccess, ...props });

  it("opens a card with a tap that keeps the focus where it is", async () => {
    const view = await drawn();
    expect(await touchAt(view.card(1), "touchstart", 50)).toBe(true);
    expect(await touchAt(view.card(1), "touchmove", 54)).toBe(true);
    expect(await touchAt(view.card(1), "touchend", 54)).toBe(true);
    expect(view.column()).not.toBeNull();
    await view.unmount();
  });

  it.each(EVERY_MODE)("opens a card of the %s with a tap on its drawing", async (mode) => {
    const view = await drawCards(mode, { quickAccess: createQuickAccess() });
    const drawing = view.card(1)?.querySelector("svg *") ?? undefined;
    expect(drawing).toBeDefined();
    await touchAt(drawing, "touchstart", 50);
    await touchAt(drawing, "touchend", 50);
    expect(view.column()).not.toBeNull();
    await view.unmount();
  });

  it("scrolls with a drag, and opens nothing", async () => {
    const view = await drawn();
    const list = view.card(1)?.parentElement as HTMLElement;
    list.style.overflowY = "auto";
    Object.defineProperty(list, "scrollHeight", { value: 900 });
    Object.defineProperty(list, "clientHeight", { value: 300 });
    await touchAt(view.card(1), "touchstart", 200);
    await touchAt(view.card(1), "touchmove", 150);
    await touchAt(view.card(1), "touchmove", 140);
    await touchAt(view.card(1), "touchend", 140);
    expect(list.scrollTop).toBe(60);
    expect(view.column()).toBeNull();
    await view.unmount();
  });

  it("opens nothing once the client takes the touch", async () => {
    const view = await drawn();
    await touchAt(view.card(1), "touchstart", 50);
    await touchAt(view.card(1), "touchcancel", 50);
    await touchAt(view.card(1), "touchend", 50);
    expect(view.column()).toBeNull();
    await view.unmount();
  });

  it("is the page's own beside the cards", async () => {
    const view = await drawn();
    expect(await touchAt(view.root() ?? undefined, "touchstart", 50)).toBe(false);
    expect(await touchAt(view.root() ?? undefined, "touchend", 50)).toBe(false);
    await view.unmount();
  });

  it("is the page's own where the menu does not fold", async () => {
    const view = await drawn({ quickAccess: undefined });
    expect(await touchAt(view.card(1), "touchstart", 50)).toBe(false);
    await view.unmount();
  });
});
