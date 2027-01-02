import { ShProvider } from "@shelveslabs/ui";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { type ContextCard, createStore, DAY, HOUR, MINUTE, translator } from "../../src/index";
import {
  CATALOGS,
  createArt,
  createDisplay,
  DEFAULT_DISPLAY,
  OverlayCardRoot,
  OverlayCards,
  type OverlayCardsProps,
  type ReentryView,
  viewsInEnglish,
} from "../../src/presentation/index";
import { reentryLine } from "../../src/presentation/reentry-view";
import { languages, startedEngine } from "./kit";
import { click, key, mount } from "./render";

const card = (appId: number, kind: "current" | "context" = "context"): ContextCard => ({
  kind,
  type: kind === "current" ? "current" : "recent",
  appId,
  name: `G${appId}`,
  score: 0.9,
  confidence: "high",
  evidence: [{ kind: "sessions-week", count: 2 }],
});
const RESULT = { cards: [card(1, "current"), card(2)], considered: 2, suppressed: 0 };

const START = Date.UTC(2026, 11, 20, 20);
const LAST = Date.UTC(2026, 10, 25, 21, 10);
const MARKS = [
  { id: "a", name: "Lighthouse Keeper", unlocked: true, hidden: false },
  { id: "b", name: "Tide Reader", unlocked: false, hidden: false, progress: 0.4 },
  { id: "c", name: "Harbor Master", unlocked: false, hidden: false },
  { id: "d", name: "The twist", unlocked: false, hidden: true, progress: 0.5 },
];
const BACK: ReentryView = {
  appId: 1,
  open: true,
  start: START,
  past: {
    end: LAST + 100 * MINUTE,
    last: { start: LAST, activeMs: 100 * MINUTE },
    activeMs: 14 * HOUR,
    sessions: 9,
  },
  savedAt: LAST + 98 * MINUTE,
  achievements: { unlocked: 18, total: 42, marks: MARKS },
};
const BARE: ReentryView = {
  ...BACK,
  past: { ...BACK.past, last: undefined, sessions: 1 },
  savedAt: undefined,
  achievements: undefined,
};

const port = { shrink: vi.fn(), reopen: vi.fn() };
const panel = { ...DEFAULT_DISPLAY, mode: "panel" as const };
const PLAY = { todayMs: 0, weekMs: 0, deviceMs: 0, sessions: 0, last: [] };

function drawn(props: Partial<OverlayCardsProps>) {
  return (
    <ShProvider pluginId="cards">
      <OverlayCards result={RESULT} display={panel} play={() => PLAY} {...props} />
    </ShProvider>
  );
}

async function cards(props: Partial<OverlayCardsProps> = {}) {
  const asked: string[] = [];
  const actions = {
    openDetail: (appId: number) => void asked.push(`detail ${appId}`),
    hide: () => undefined,
    onLeave: () => undefined,
  };
  const all = { reentry: BACK, actions, ...props };
  const view = await mount(drawn(all));
  const c = view.container;
  return {
    ...view,
    asked,
    draw: (more: Partial<OverlayCardsProps>) =>
      act(async () => view.root.render(drawn({ ...all, ...more }))),
    card: (at: number) => c.querySelectorAll<HTMLElement>(".ql-card")[at],
    lines: () => [...c.querySelectorAll(".ql-reentry-line")].map((line) => line.textContent),
    column: () => c.querySelector(".sh-layer-flyout"),
    rows: () =>
      [...c.querySelectorAll(".sh-layer-flyout .sh-row")].map((row) =>
        [".sh-row__label", ".sh-row__value"].map((part) => row.querySelector(part)?.textContent),
      ),
  };
}

const LINE = "Back after 24 days · last save 24 days ago";

describe("Reentry's line", () => {
  const away = (ms: number, savedMs?: number) => {
    const savedAt = savedMs === undefined ? undefined : START - savedMs;
    return { ...BARE, past: { ...BARE.past, end: START - ms }, savedAt };
  };
  const inPortuguese = translator(CATALOGS[1]);

  it.each([
    [away(20 * MINUTE), "Back the next day", "De volta no dia seguinte"],
    [away(DAY + HOUR), "Back after 1 day", "De volta depois de 1 dia"],
    [
      away(5 * DAY, 6 * DAY),
      "Back after 5 days · last save 6 days ago",
      "De volta depois de 5 dias · último save há 6 dias",
    ],
    [
      away(5 * DAY, 2 * HOUR),
      "Back after 5 days · last save 2 h ago",
      "De volta depois de 5 dias · último save há 2 h",
    ],
  ])("counts whole days, and hours under one (%#)", (view, english, portuguese) => {
    expect(reentryLine(view, viewsInEnglish)).toBe(english);
    expect(reentryLine(view, inPortuguese)).toBe(portuguese);
  });
});

describe("Reentry on the running game's card", () => {
  it.each(["stack", "list", "grid"] as const)(
    "takes the reason's place in the %s",
    async (mode) => {
      const view = await cards({ display: { ...panel, mode } });
      expect(view.card(0)?.className).toContain("ql-card--reentry");
      expect(view.card(0)?.querySelector(".sh-layer-card__title")?.textContent).toBe("Reentry");
      expect(view.card(0)?.querySelector(".sh-layer-card__detail")?.textContent).toBe(LINE);
      expect(view.lines()).toEqual([]);
      await view.unmount();
    },
  );

  it("opens the rest of it, and shrinks there, in the other layouts", async () => {
    const view = await cards({ display: { ...panel, mode: "list" }, reentryActions: port });
    await click(view.card(0));
    const inside = () => [...(view.column()?.querySelectorAll<HTMLElement>(".ql-card") ?? [])];
    expect(inside().map((c) => c.getAttribute("aria-label") ?? c.textContent)).toEqual([
      `G1${LINE}`,
      "Last session: Nov 25, 9:10 PM · 1 h 40 min",
      "Your journey: 14 h 00 min over 9 sessions",
      "Last save: Nov 25, 10:48 PM",
      "Lighthouse Keeper: Unlocked",
      "Tide Reader: 40%",
      "Harbor Master: Locked",
      "Hidden achievement: Locked",
      "Back",
      "Shrink Reentry",
      "Open statistics",
    ]);
    port.shrink.mockClear();
    await click(inside().at(-2));
    expect(port.shrink).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  it("puts the achievements under the card, with no focus stop of their own", async () => {
    const view = await cards();
    const bar = view.card(0)?.querySelector(".sh-achievement-bar");
    const names = [...(bar?.querySelectorAll("[role=img]") ?? [])].map((m) => m.ariaLabel);
    expect(names).toEqual([
      "Lighthouse Keeper",
      "Tide Reader",
      "Harbor Master",
      "Hidden achievement",
    ]);
    expect(bar?.textContent).toContain("18/42");
    expect(view.card(0)?.querySelectorAll("[tabindex]")).toHaveLength(0);
    await view.unmount();
  });

  it("is the usual card once shrunk, with the bar only when it is kept", async () => {
    const usual = await cards({ reentry: null });
    const plain = usual.card(0)?.outerHTML;
    const other = usual.card(1)?.outerHTML;
    await usual.draw({ reentry: BACK });
    expect(usual.card(1)?.outerHTML).toBe(other);
    await usual.draw({ reentry: { ...BACK, open: false, achievements: undefined } });
    expect(usual.card(0)?.outerHTML).toBe(plain);
    await usual.draw({ reentry: { ...BACK, open: false } });
    expect(usual.card(0)?.textContent).toContain("Current session");
    expect(usual.card(0)?.querySelector(".sh-achievement-bar")).not.toBeNull();
    expect(usual.lines()).toEqual([]);
    await usual.unmount();
  });

  it("is of the running game alone", async () => {
    const view = await cards({ reentry: { ...BACK, appId: 2 } });
    expect(view.container.querySelector(".ql-card--reentry")).toBeNull();
    await view.unmount();
  });
});

describe("Reentry in the panel", () => {
  it("adds the last session and the journey to the card", async () => {
    const view = await cards();
    expect(view.lines()).toEqual([
      "Last session: Nov 25 · 1 h 40 min",
      "Your journey: 14 h 00 min over 9 sessions",
    ]);
    await view.draw({ reentry: BARE });
    expect(view.lines()).toEqual(["Your journey: 14 h 00 min in 1 session"]);
    await view.unmount();
  });

  it("opens the rest of it beside the card", async () => {
    const view = await cards();
    await click(view.card(0));
    expect(view.column()?.querySelector(".sh-section__title")?.textContent).toBe("G1");
    expect(view.column()?.querySelector(".sh-section__note")?.textContent).toBe(LINE);
    expect(view.rows()).toEqual([
      ["Last session", "Nov 25, 9:10 PM · 1 h 40 min"],
      ["Your journey", "14 h 00 min over 9 sessions"],
      ["Last save", "Nov 25, 10:48 PM"],
      ["Lighthouse Keeper", "Unlocked"],
      ["Tide Reader", "40%"],
      ["Harbor Master", "Locked"],
      ["Hidden achievement", "Locked"],
    ]);
    expect(view.column()?.textContent).toContain("18/42");
    await click(view.column()?.querySelector(".sh-btn"));
    expect(view.asked).toEqual(["detail 1"]);
    await view.unmount();
  });

  it("shrinks and opens again from the column, with the focus on the same button", async () => {
    const view = await cards({ reentryActions: port });
    const button = () => view.column()?.querySelector<HTMLElement>(".sh-btn");
    const shrunk = { ...BACK, open: false, achievements: undefined };
    await click(view.card(0));
    expect(button()?.textContent).toBe("Shrink Reentry");
    button()?.focus();
    await click(button());
    await view.draw({ reentry: shrunk, reentryActions: port });
    expect(view.rows()).toHaveLength(7);
    expect(button()?.textContent).toBe("Open Reentry");
    expect(document.activeElement).toBe(button());
    await click(button());
    expect(port.shrink).toHaveBeenCalledTimes(1);
    expect(port.reopen).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  it("opens again from the usual column of a card already shrunk", async () => {
    const shrunk = { ...BACK, open: false };
    const view = await cards({ reentry: shrunk, reentryActions: port });
    const buttons = () => [...(view.column()?.querySelectorAll<HTMLElement>(".sh-btn") ?? [])];
    await click(view.card(0));
    expect(view.rows()[0]?.[0]).toBe("Today");
    expect(buttons().map((b) => b.textContent)).toEqual(["Open Reentry", "Open statistics"]);
    buttons()[0]?.focus();
    await view.draw({ reentry: null, reentryActions: port });
    expect(buttons().map((b) => b.textContent)).toEqual(["Open statistics"]);
    expect(document.activeElement).toBe(buttons()[0]);
    await view.unmount();
  });

  it("offers neither in another game's column", async () => {
    const view = await cards({ reentryActions: port });
    await click(view.card(1));
    expect(view.column()?.textContent).not.toContain("Shrink Reentry");
    await view.unmount();
  });

  it("leaves out what is not known", async () => {
    const view = await cards({ reentry: BARE });
    await click(view.card(0));
    expect(view.rows()).toEqual([["Your journey", "14 h 00 min in 1 session"]]);
    expect(view.column()?.textContent).not.toContain("Achievements");
    await view.unmount();
  });

  it("keeps the column through a shrink, until it closes back to the card", async () => {
    const view = await cards();
    await click(view.card(0));
    await view.draw({ reentry: { ...BACK, open: false, achievements: undefined } });
    expect(view.rows()).toHaveLength(7);
    await key(document.activeElement, "Escape");
    expect(view.column()).toBeNull();
    expect(document.activeElement).toBe(view.card(0));
    await click(view.card(0));
    expect(view.rows()[0]?.[0]).toBe("Today");
    await view.unmount();
  });
});

describe("the cards over an engine", () => {
  it("follow the edition's Reentry", async () => {
    const { engine } = await startedEngine("week-of-play");
    const appId = engine.current()?.appId ?? 0;
    const state = createStore<{ readonly reentry: ReentryView | null }>({ reentry: null });
    const view = await mount(
      <OverlayCardRoot
        engine={engine}
        display={createDisplay({ declared: DEFAULT_DISPLAY })}
        art={createArt({ source: null })}
        i18n={languages().i18n}
        reentry={{ state, shrink: () => undefined, reopen: () => undefined }}
      />,
    );
    const open = () => view.container.querySelectorAll(".ql-card--reentry").length;
    expect(open()).toBe(0);
    await act(async () => state.set({ reentry: { ...BACK, appId } }));
    expect(open()).toBe(1);
    await act(async () => state.set({ reentry: null }));
    expect(open()).toBe(0);
    await view.unmount();
    await engine.dispose();
  });
});
