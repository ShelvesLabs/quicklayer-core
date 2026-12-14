import { type HostUiPort, ShProvider } from "@shelveslabs/ui";
import { act, createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { CardType, ContextCard } from "../../src/index";
import {
  type ArtSource,
  type CardActions,
  createArt,
  createCardsFocus,
  createDisplay,
  DEFAULT_DISPLAY,
  type DisplayOptions,
  GRID_SIZES,
  type GridSize,
  gridShape,
  createCardsReload,
  OverlayCardRoot,
  OVERLAY_CSS,
  OverlayCards,
  quietText,
} from "../../src/presentation/index";
import { flush } from "../helpers";
import { languages, startedEngine } from "./kit";
import { click, mount } from "./render";

const TYPES: CardType[] = ["current", "recent", "streak", "resume", "achievement"];

/** Five ranked cards, one of each type. */
const fiveCards: ContextCard[] = TYPES.map((type, i) => ({
  kind: type === "current" ? "current" : "context",
  type,
  appId: i + 1,
  name: `G${i}`,
  score: 0.9,
  confidence: "high",
  evidence: [],
}));
const five = { cards: fiveCards, considered: 5, suppressed: 0 };
const none = { cards: [], empty: "no-data" as const, considered: 0, suppressed: 0 };

const options = (patch: Partial<DisplayOptions>): DisplayOptions => ({
  ...DEFAULT_DISPLAY,
  ...patch,
});

/** The first `n` of six ranked cards, one more than the five types. */
const ranked = (n: number) => {
  const six = [...fiveCards, { ...fiveCards[1], appId: 6, name: "G5" }];
  return { cards: six.slice(0, n), considered: n, suppressed: 0 };
};

/** The first `n` of six cards with no running game among them. */
const others = (n: number) => {
  const six = [
    ...fiveCards.slice(1),
    { ...fiveCards[1], appId: 6, name: "G5" },
    { ...fiveCards[2], appId: 7, name: "G6" },
  ];
  return { cards: six.slice(0, n), considered: n, suppressed: 0 };
};

/** The grid's columns on the container and the rows the cards under the leading one take. */
function gridOf(container: HTMLElement) {
  const slot = container.querySelector<HTMLElement>(".ql-slot");
  const cards = container.querySelectorAll(".ql-card:not(.ql-card--lead)").length;
  const columns = Number(slot?.style.getPropertyValue("--ql-cols"));
  return { cards, columns, rows: Math.ceil(cards / columns) };
}

async function layout(display: DisplayOptions) {
  const view = await mount(<OverlayCards result={five} display={display} />);
  const slot = view.container.querySelector(".ql-slot");
  const shown = {
    mode: slot?.getAttribute("data-ql-mode"),
    grid: slot?.getAttribute("data-ql-grid") ?? null,
    text: slot?.getAttribute("data-ql-text") ?? null,
    cards: view.container.querySelectorAll(".ql-card").length,
    rows: display.mode === "grid" ? gridOf(view.container).rows : null,
    lead: slot?.getAttribute("data-ql-lead") ?? null,
  };
  await view.unmount();
  return shown;
}

async function iconsOf(display: DisplayOptions, art: Parameters<typeof OverlayCards>[0]["art"]) {
  const view = await mount(<OverlayCards result={five} display={display} art={art} />);
  const icons = [...view.container.querySelectorAll(".ql-card .ql-icon")];
  const found = icons.map((i) => i.getAttribute("data-ql-type") ?? i.getAttribute("src"));
  await view.unmount();
  return found;
}

async function denseOf(mode: "stack" | "list", n: number) {
  const view = await mount(<OverlayCards result={ranked(n)} display={options({ mode })} />);
  const dense = view.container.querySelector(".ql-slot")?.getAttribute("data-ql-dense") ?? null;
  await view.unmount();
  return dense;
}

describe("overlay cards", () => {
  it("previews the forced layouts up to the mode's capacity", async () => {
    for (const forced of ["compact", "800p", "1080p"] as const) {
      const view = await mount(<OverlayCards result={five} layout={forced} />);
      expect(view.container.querySelector(".ql-slot")?.getAttribute("data-ql-layout")).toBe(forced);
      expect(view.container.querySelectorAll(".ql-card")).toHaveLength(5);
      await view.unmount();
    }
    expect(quietText(none, "paused")).toMatch(/paused/);
    expect(quietText(none, "capture-unavailable")).toMatch(/not available/);
    expect(quietText({ ...none, empty: "thin-evidence" }, null)).toMatch(/Not enough play/);
  });

  it("lays the cards out by mode: the stack, the list and every grid size", async () => {
    const flat = { grid: null, text: null, cards: 5, rows: null, lead: "on" };
    expect(await layout(options({ mode: "stack" }))).toEqual({ mode: "stack", ...flat });
    expect(await layout(options({ mode: "list" }))).toEqual({ mode: "list", ...flat });
    const sizes: GridSize[] = [2, 3, 4, 6];
    const grids = sizes.flatMap((gridSize) =>
      (["beside", "below"] as const).map((gridText) => ({ gridSize, gridText })),
    );
    for (const { gridSize, gridText } of grids)
      expect(await layout(options({ mode: "grid", gridSize, gridText }))).toEqual({
        mode: "grid",
        grid: `${gridSize}`,
        text: gridText,
        cards: Math.min(gridSize, 5),
        // The running game's card takes a row of its own above them.
        rows: gridSize > 4 ? 2 : 1,
        lead: "on",
      });
  });

  it("shows the card's art when known, a type icon otherwise, or none", async () => {
    const art = { 3: { capsule: ["/assets/3/p.jpg"], icon: ["/assets/3/icon.jpg"] } };
    expect(await iconsOf(options({ mode: "grid", gridSize: 6 }), art)).toEqual([
      "current",
      "recent",
      "/assets/3/p.jpg",
      "resume",
      "achievement",
    ]);
    expect(await iconsOf(options({ mode: "stack" }), art)).toEqual([
      "current",
      "recent",
      "/assets/3/icon.jpg",
      "resume",
      "achievement",
    ]);
    for (const mode of ["stack", "list", "grid"] as const)
      expect(await iconsOf(options({ mode, icons: false }), art)).toEqual([]);
  });

  it("shows the picture chosen for the layout, or the kind's icon", async () => {
    const art = {
      3: { capsule: ["/3/cover.jpg"], icon: ["/3/icon.jpg"], header: ["/3/banner.jpg"] },
    };
    const third = async (patch: Partial<DisplayOptions>) => (await iconsOf(options(patch), art))[2];
    expect(await third({ mode: "stack", picture: "cover" })).toBe("/3/cover.jpg");
    expect(await third({ mode: "list", picture: "banner" })).toBe("/3/banner.jpg");
    expect(await third({ mode: "grid", gridSize: 6, gridPicture: "banner" })).toBe("/3/banner.jpg");
    expect(await third({ mode: "grid", gridSize: 6, gridPicture: "icon" })).toBe("/3/icon.jpg");
    // The grid's choice holds in the grid, the other one stacked and in the list.
    expect(await third({ mode: "stack", gridPicture: "banner" })).toBe("/3/icon.jpg");
    expect(await third({ mode: "stack", picture: "kind" })).toBe("streak");
    expect(await third({ mode: "grid", gridSize: 6, gridPicture: "kind" })).toBe("streak");
  });

  it("names a game by the client when its sessions have no name, by its id when nothing does", async () => {
    const nameless = { ...five, cards: fiveCards.map(({ name: _n, ...card }) => card) };
    const names = (appId: number) => (appId === 2 ? "Birch Hollow" : undefined);
    const view = await mount(<OverlayCards result={nameless} names={names} />);
    const shown = [...view.container.querySelectorAll(".ql-card__name")].map((n) => n.textContent);
    expect(shown.slice(0, 3)).toEqual(["App 1", "Birch Hollow", "App 3"]);
    await view.unmount();
    const named = await mount(<OverlayCards result={five} names={() => "Other"} />);
    expect(named.container.querySelector(".ql-card__name")?.textContent).toBe("G0");
    await named.unmount();
  });

  it("lays the grid out in rows by the number of cards, not its size", async () => {
    // Cards shown → [columns, rows]: one row up to three, then 2+2, 3+2, 3+3.
    const expected: Record<number, number[]> = {
      1: [1, 1],
      2: [2, 1],
      3: [3, 1],
      4: [2, 2],
      5: [3, 2],
      6: [3, 2],
    };
    const cases = [1, 2, 3, 4, 5, 6].flatMap((n) =>
      GRID_SIZES.filter((size) => size >= n).map((gridSize) => ({ n, gridSize })),
    );
    for (const { n, gridSize } of cases) {
      const shape = gridShape(n);
      expect([shape.columns, shape.rows]).toEqual(expected[n]);
      const view = await mount(
        <OverlayCards result={others(n)} display={options({ mode: "grid", gridSize })} />,
      );
      const grid = gridOf(view.container);
      expect([grid.cards, grid.columns, grid.rows]).toEqual([n, ...(expected[n] ?? [])]);
      await view.unmount();
    }
  });

  it("makes four to six cards dense in the stack and the list, never fewer", async () => {
    const cases = (["stack", "list"] as const).flatMap((mode) =>
      [1, 2, 3, 4, 5, 6].map((n) => ({ mode, n })),
    );
    for (const { mode, n } of cases) expect(await denseOf(mode, n)).toBe(n >= 4 ? "on" : null);
    const grid = await mount(
      <OverlayCards result={ranked(6)} display={options({ mode: "grid", gridSize: 6 })} />,
    );
    expect(grid.container.querySelector(".ql-slot")?.hasAttribute("data-ql-dense")).toBe(false);
    await grid.unmount();
  });

  it("keeps a crowded or narrow card's font size", () => {
    const rule = (selector: string) =>
      OVERLAY_CSS.split("\n").find((line) => line.includes(selector)) ?? "";
    expect(rule('[data-ql-dense="on"] .ql-card{')).not.toContain("font-size");
    const narrow = OVERLAY_CSS.match(/@container \(max-width:\d+px\)\{[^@]*/g) ?? [];
    expect(narrow).toHaveLength(1);
    expect(narrow[0]).not.toContain("font-size");
    expect(narrow[0]).toContain(':not([data-ql-text="beside"]) .ql-card--icon');
  });

  it("fits the grid's blocks to the area's height as well as its width", async () => {
    const view = await mount(
      <OverlayCards result={others(5)} display={options({ mode: "grid", gridSize: 6 })} />,
    );
    const slot = view.container.querySelector<HTMLElement>(".ql-slot");
    expect(slot?.getAttribute("data-ql-rows")).toBe("2");
    expect(slot?.style.getPropertyValue("--ql-rows")).toBe("2");
    expect(slot?.style.getPropertyValue("--ql-cols")).toBe("3");
    await view.unmount();
    const block = OVERLAY_CSS.split("\n").find((line) => line.includes("--ql-block:"));
    expect(block).toContain("100cqb");
    expect(OVERLAY_CSS).toContain('[data-ql-mode="grid"]{justify-content:center');
  });

  it("sets the native list on one block of the overlay surface", () => {
    const block = OVERLAY_CSS.split("\n").find((line) =>
      line.includes('[data-ql-mode="list"][data-ql-appearance="native"] .ql-items{'),
    );
    expect(block).toContain("background:var(--ql-layer-bg)");
    expect(block).toContain("border-radius:var(--ql-layer-radius)");
    expect(OVERLAY_CSS).toContain("--ql-layer-bg:var(--ql-surface-overlay);");
  });

  it("sets a game's name and the reason on one line each, to move while the card has the focus", async () => {
    const view = await mount(<OverlayCards result={ranked(1)} />);
    const card = view.container.querySelector(".ql-card");
    for (const part of [".ql-card__name", ".ql-card__why"]) {
      expect(card?.querySelector(part)?.classList.contains("sh-scrolling-text")).toBe(true);
    }
    expect(card?.querySelector(".ql-card__name")?.textContent).toBe("G0");
    await view.unmount();
    expect(OVERLAY_CSS).not.toContain("line-clamp");
  });

  it("marks the slot with the look, and gives no card an accent strip", async () => {
    for (const appearance of ["native", "clean"] as const) {
      const view = await mount(<OverlayCards result={five} display={options({ appearance })} />);
      const slot = view.container.querySelector(".ql-slot");
      expect(slot?.getAttribute("data-ql-appearance")).toBe(appearance);
      await view.unmount();
    }
    expect(OVERLAY_CSS).not.toMatch(/inset/);
  });

  it("leads with the running game's card in every mode, set apart without a strip", async () => {
    const rule = (selector: string) =>
      OVERLAY_CSS.split("\n").find((line) => line.includes(selector)) ?? "";
    for (const mode of ["stack", "list", "grid"] as const) {
      const view = await mount(
        <OverlayCards result={five} display={options({ mode, gridSize: 6 })} />,
      );
      const cards = [...view.container.querySelectorAll(".ql-card")];
      expect(cards[0]?.classList.contains("ql-card--lead")).toBe(true);
      expect(cards.filter((card) => card.classList.contains("ql-card--lead"))).toHaveLength(1);
      expect(view.container.querySelector(".ql-slot")?.getAttribute("data-ql-lead")).toBe("on");
      await view.unmount();
    }
    expect(rule('[data-ql-mode="stack"] .ql-card.ql-card--lead{')).toContain(
      "width:min(var(--ql-lead-width)",
    );
    expect(rule('[data-ql-mode="list"] .ql-card.ql-card--lead{')).toContain(
      "background:var(--ql-lead-bg)",
    );
    expect(rule('[data-ql-mode="grid"] .ql-card--lead{')).toContain("flex:0 0 100%");
    expect(rule(".ql-card--lead .ql-card__title{")).toContain("color:var(--ql-lead-accent)");
  });

  it("counts the grid's columns without the running game's card, and leads with none without it", async () => {
    const view = await mount(
      <OverlayCards result={five} display={options({ mode: "grid", gridSize: 6 })} />,
    );
    const slot = view.container.querySelector<HTMLElement>(".ql-slot");
    expect(slot?.style.getPropertyValue("--ql-cols")).toBe("2");
    expect(slot?.getAttribute("data-ql-rows")).toBe("2");
    await view.unmount();
    for (const mode of ["stack", "list", "grid"] as const) {
      const plain = await mount(<OverlayCards result={others(3)} display={options({ mode })} />);
      expect(plain.container.querySelector(".ql-card--lead")).toBeNull();
      expect(plain.container.querySelector(".ql-slot")?.hasAttribute("data-ql-lead")).toBe(false);
      await plain.unmount();
    }
  });

  it("draws the native look on the overlay card's own surface and the clean one flat", () => {
    const rules = OVERLAY_CSS.split("\n");
    const native = rules.filter((line) => line.includes('data-ql-appearance="native"'));
    expect(native.every((line) => line.includes('[data-ql-mode="list"]'))).toBe(true);
    const clean = rules.find((line) => line.includes('[data-ql-appearance="clean"] .ql-card{'));
    expect(clean).toContain("background:var(--ql-card-bg-clean)");
    expect(clean).toContain("box-shadow:none");
  });

  it("tries the art candidates in order and falls back to the type icon", async () => {
    const art = { 1: { capsule: [], icon: ["/a.jpg", "/b.jpg"] }, 2: { capsule: [], icon: [] } };
    const view = await mount(<OverlayCards result={ranked(2)} art={art} />);
    const shown = () =>
      [...view.container.querySelectorAll(".ql-card .ql-icon")].map(
        (i) => i.getAttribute("src") ?? i.getAttribute("data-ql-type"),
      );
    const fail = () =>
      act(async () => {
        view.container.querySelector("img")?.dispatchEvent(new Event("error"));
      });
    expect(shown()).toEqual(["/a.jpg", "recent"]);
    await fail();
    expect(shown()).toEqual(["/b.jpg", "recent"]);
    await fail();
    expect(shown()).toEqual(["current", "recent"]);
    await view.unmount();
  });

  it("starts a card again from the address that loaded and skips the ones that failed", async () => {
    const memory = createArt({ source: null });
    const art = { 1: { capsule: [], icon: ["/own.png", "/copy.jpg", "/store.jpg"] } };
    const cards = () => <OverlayCards result={ranked(1)} art={art} memory={memory} />;
    const first = await mount(cards());
    await imageEvent(first.container, "error");
    await imageEvent(first.container, "load", 64);
    expect(memory.lastLoaded(1, "icon")).toBe("/copy.jpg");
    await first.unmount();
    const again = await mount(cards());
    expect(again.container.querySelector("img")?.getAttribute("src")).toBe("/copy.jpg");
    await again.unmount();
    memory.loaded(1, "icon", "/gone.jpg");
    const later = await mount(cards());
    expect(later.container.querySelector("img")?.getAttribute("src")).toBe("/copy.jpg");
    await later.unmount();
  });

  it("draws a held store image from memory and remembers the store's address", async () => {
    const memory = createArt({ source: null });
    const held = {
      ...memory,
      held: (address: string) => (address === "/store.jpg" ? "blob:x" : address),
    };
    const art = { 1: { capsule: [], icon: ["/store.jpg"] } };
    const view = await mount(<OverlayCards result={ranked(1)} art={art} memory={held} />);
    expect(view.container.querySelector("img")?.getAttribute("src")).toBe("blob:x");
    await imageEvent(view.container, "load", 32);
    expect(memory.lastLoaded(1, "icon")).toBe("/store.jpg");
    await view.unmount();
  });

  it("counts an image with nothing to draw as failed", async () => {
    const art = { 1: { capsule: [], icon: ["/empty.png", "/b.jpg"] } };
    const view = await mount(<OverlayCards result={ranked(1)} art={art} />);
    await imageEvent(view.container, "load", 0);
    expect(view.container.querySelector("img")?.getAttribute("src")).toBe("/b.jpg");
    await view.unmount();
  });

  it("keeps the picture on screen when only the revisions change", async () => {
    const art = (revision: number) => ({
      1: { capsule: [], icon: [`/own.png?c=${revision}`, "/store.jpg"] },
    });
    const view = await mount(<OverlayCards result={ranked(1)} art={art(1)} />);
    const before = view.container.querySelector("img");
    await act(async () => view.root.render(<OverlayCards result={ranked(1)} art={art(2)} />));
    const after = view.container.querySelector("img");
    expect(after).toBe(before);
    expect(after?.getAttribute("src")).toBe("/own.png?c=2");
    await view.unmount();
  });
});

async function imageEvent(container: HTMLElement, type: "load" | "error", width = 0) {
  const image = container.querySelector("img");
  if (!image) throw new Error("no image");
  Object.defineProperty(image, "naturalWidth", { configurable: true, value: width });
  await act(async () => {
    image.dispatchEvent(new Event(type));
  });
}

function artSource(reads: number[]): ArtSource {
  return {
    read: async (appId) => {
      reads.push(appId);
      return { capsule: [], icon: [`/art/${appId}.jpg`, "javascript:alert(1)", " "] };
    },
  };
}

async function rootOver(scenario: string) {
  const { engine } = await startedEngine(scenario);
  const reads: number[] = [];
  const art = createArt({ source: artSource(reads) });
  const display = createDisplay({ declared: DEFAULT_DISPLAY });
  const { i18n, change } = languages();
  const element = (
    <OverlayCardRoot engine={engine} display={display} art={art} i18n={i18n} pluginId="cards" />
  );
  return { engine, reads, art, display, change, element };
}

describe("the cards root", () => {
  it("leaves the games hidden from the cards out at the next ranking", async () => {
    const { engine } = await startedEngine("week-of-play");
    const shown = engine.rankNow().cards.map((card) => card.appId);
    expect(shown.length).toBeGreaterThan(1);
    engine.updateSettings({ hiddenGames: shown.slice(0, 2) });
    const after = engine.rankNow().cards.map((card) => card.appId);
    expect(after.filter((appId) => shown.slice(0, 2).includes(appId))).toEqual([]);
    await engine.dispose();
  });

  it("draws the ranking inert, the running game first, with its art read once", async () => {
    const { reads, element, engine } = await rootOver("week-of-play");
    const view = await mount(element);
    await act(flush);
    const slot = view.container.querySelector(".ql-slot");
    expect(slot?.hasAttribute("inert")).toBe(true);
    const names = [...view.container.querySelectorAll(".ql-card__name")].map((n) => n.textContent);
    expect(names[0]).toBe("Sunpatch Farm");
    expect(view.container.querySelector(".ql-card--current .ql-card__why")?.textContent).toBe(
      "42 min so far",
    );
    expect(reads.length).toBe(names.length);
    expect(view.container.querySelector("img")?.getAttribute("src")).toBe("/art/910006.jpg");
    await view.unmount();
    await engine.dispose();
  });

  it("reads the art again on the next drawing, never in the same one", async () => {
    const { reads, element, engine } = await rootOver("week-of-play");
    const first = await mount(element);
    await act(flush);
    await first.unmount();
    const second = await mount(element);
    await act(flush);
    expect(reads.length).toBe(2 * new Set(reads).size);
    await second.unmount();
    await engine.dispose();
  });

  it("shows one quiet note on thin evidence and while paused", async () => {
    const thin = await rootOver("thin-evidence");
    const view = await mount(thin.element);
    expect(view.container.querySelectorAll(".ql-card")).toHaveLength(1);
    expect(view.container.querySelector(".ql-slot")?.getAttribute("data-ql-state")).toBe("quiet");
    await view.unmount();
    await thin.engine.dispose();
    const busy = await rootOver("busy-month");
    const paused = await mount(busy.element);
    await act(() => busy.engine.setPaused(true));
    expect(paused.container.querySelector(".ql-card__why")?.textContent).toMatch(/paused/);
    await paused.unmount();
    await busy.engine.dispose();
  });

  it("follows a language change and the display options in the same mount", async () => {
    const { element, change, display, engine } = await rootOver("busy-month");
    const view = await mount(element);
    await change("pt-BR");
    expect(view.container.querySelector(".ql-card__title")?.textContent).toBe("Sessão atual");
    await act(async () => display.updateDeclared(options({ mode: "grid", gridSize: 2 })));
    expect(view.container.querySelectorAll(".ql-card")).toHaveLength(2);
    await view.unmount();
    await engine.dispose();
  });

  it("draws the cards anew once after a drawing throws, and reports each failure", async () => {
    const { engine, art, display } = await rootOver("week-of-play");
    // Throws until the failure is reported, the first time; for good the second.
    let broken = true;
    const flaky = {
      state: engine.state,
      rankNow: () => {
        if (broken) throw new Error("drawing failed");
        return engine.rankNow();
      },
    };
    const { i18n } = languages();
    const errors: unknown[] = [];
    const element = (
      <OverlayCardRoot
        engine={flaky}
        display={display}
        art={art}
        i18n={i18n}
        pluginId="cards"
        onError={(error) => {
          errors.push(error);
          broken = errors.length > 1;
        }}
      />
    );
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = await mount(element);
    await act(flush);
    expect(errors).toHaveLength(1);
    expect(view.container.querySelectorAll(".ql-card").length).toBeGreaterThan(0);
    broken = true;
    await act(async () => engine.state.set({ revision: engine.state.get().revision + 1 }));
    expect(errors).toHaveLength(2);
    expect(view.container.querySelector(".ql-slot")).toBeNull();
    quiet.mockRestore();
    await view.unmount();
    await engine.dispose();
  });

  it("draws the cards again on a reload, also after they were left out", async () => {
    const { engine, art, display } = await rootOver("week-of-play");
    let failing = true;
    const flaky = {
      state: engine.state,
      rankNow: () => {
        if (failing) throw new Error("drawing failed");
        return engine.rankNow();
      },
    };
    const reload = createCardsReload();
    const { i18n } = languages();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = await mount(
      <OverlayCardRoot
        engine={flaky}
        display={display}
        art={art}
        i18n={i18n}
        pluginId="cards"
        reload={reload}
      />,
    );
    await act(flush);
    expect(view.container.querySelector(".ql-slot")).toBeNull();
    failing = false;
    await act(async () => reload.reload());
    expect(view.container.querySelectorAll(".ql-card").length).toBeGreaterThan(0);
    const first = view.container.querySelector(".ql-slot");
    await act(async () => reload.reload());
    expect(view.container.querySelector(".ql-slot")).not.toBe(first);
    quiet.mockRestore();
    await view.unmount();
    await engine.dispose();
  });
});

/** What a test's cards were asked to do. */
function recordedActions() {
  const asked: string[] = [];
  const actions: CardActions = {
    openDetail: (appId) => void asked.push(`detail ${appId}`),
    openGame: (appId) => void asked.push(`game ${appId}`),
    play: (appId) => void asked.push(`play ${appId}`),
    hide: (appId) => void asked.push(`hide ${appId}`),
    onLeave: () => void asked.push("leave"),
  };
  return { asked, actions };
}

// The client's focus wrapper as far as the cards use it: A, the options button and B.
function Target(props: Record<string, unknown>) {
  const press = (name: string) => () => (props[name] as (() => void) | undefined)?.();
  return createElement(
    "div",
    {
      className: props.className,
      role: props.role,
      ref: props.ref,
      tabIndex: 0,
      onClick: press("onActivate"),
      onContextMenu: press("onOptionsButton"),
      onKeyDown: (e: KeyboardEvent) => e.key === "Escape" && press("onCancelButton")(),
    },
    props.children as ReactNode,
  );
}

const CLIENT = { focus: { FocusTarget: Target } } as HostUiPort;

function focusable(children: ReactNode, ui?: HostUiPort) {
  return mount(
    <ShProvider pluginId="cards" ui={ui}>
      {children}
    </ShProvider>,
  );
}

const key = (el: Element | null | undefined, k: string) =>
  act(async () => {
    el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  });

describe("the cards that take the focus", () => {
  it("make every card one stop in each mode, the running game's included", async () => {
    for (const mode of ["stack", "list", "grid"] as const) {
      const { actions } = recordedActions();
      const view = await focusable(
        <OverlayCards result={five} display={options({ mode, gridSize: 6 })} actions={actions} />,
      );
      const slot = view.container.querySelector(".ql-slot");
      expect(slot?.hasAttribute("inert")).toBe(false);
      const stops = [...view.container.querySelectorAll(".ql-card[tabindex]")];
      expect(stops).toHaveLength(5);
      expect(stops[0]?.classList.contains("ql-card--lead")).toBe(true);
      await view.unmount();
    }
    const inert = await mount(<OverlayCards result={five} />);
    expect(inert.container.querySelector(".ql-slot")?.hasAttribute("inert")).toBe(true);
    expect(inert.container.querySelector("[tabindex]")).toBeNull();
    await inert.unmount();
  });

  it("open the game's detail on A and give the focus back on Right and B", async () => {
    const { asked, actions } = recordedActions();
    const view = await focusable(<OverlayCards result={five} actions={actions} />);
    const second = view.container.querySelectorAll(".ql-card[tabindex]")[1];
    await key(second, "Enter");
    await key(second, "ArrowRight");
    await key(second, "ArrowDown");
    await key(second, "Escape");
    expect(asked).toEqual(["detail 2", "leave", "leave"]);
    await view.unmount();
  });

  it("take the focus on the first card when the edition asks, and only while one is drawn", async () => {
    const focus = createCardsFocus();
    const { actions } = recordedActions();
    expect(focus.focusCards()).toBe(false);
    const view = await focusable(<OverlayCards result={five} actions={actions} focus={focus} />);
    expect(focus.focusCards()).toBe(true);
    expect(document.activeElement).toBe(view.container.querySelector(".ql-card[tabindex]"));
    await view.unmount();
    expect(focus.focusCards()).toBe(false);
  });

  it("offer the four things to do with the game from the options button", async () => {
    const { asked, actions } = recordedActions();
    const view = await focusable(<OverlayCards result={five} actions={actions} />, CLIENT);
    const c = view.container;
    const stops = () => [...c.querySelectorAll(".ql-card")];
    const items = () => [...c.querySelectorAll("[role=menuitem]")].map((i) => i.textContent);
    await act(async () =>
      stops()[0]?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })),
    );
    expect(items()).toEqual([
      "See in QuickLayer",
      "Game page",
      "Back to the game",
      "Hide from the cards",
    ]);
    const pick = (label: string) =>
      click(
        [...c.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
          (i) => i.textContent === label,
        ),
      );
    await pick("Back to the game");
    expect(items()).toEqual([]);
    await act(async () =>
      stops()[1]?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })),
    );
    expect(items()).toContain("Play");
    await pick("Hide from the cards");
    await act(async () =>
      stops()[2]?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })),
    );
    await pick("Game page");
    await act(async () =>
      stops()[3]?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })),
    );
    await pick("See in QuickLayer");
    expect(asked).toEqual(["play 1", "hide 2", "game 3", "detail 4"]);
    await view.unmount();
  });

  it("leave out of the menu what the edition does not offer", async () => {
    const { asked, actions } = recordedActions();
    const { openGame: _game, play: _play, ...some } = actions;
    const view = await focusable(<OverlayCards result={five} actions={some} />, CLIENT);
    const c = view.container;
    await act(async () =>
      c.querySelector(".ql-card")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })),
    );
    const items = [...c.querySelectorAll("[role=menuitem]")].map((i) => i.textContent);
    expect(items).toEqual(["See in QuickLayer", "Hide from the cards"]);
    expect(asked).toEqual([]);
    await view.unmount();
  });
});
