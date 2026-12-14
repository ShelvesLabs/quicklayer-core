import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import type { CardType, ContextCard } from "../../src/index";
import {
  type ArtSource,
  createArt,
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
import { mount } from "./render";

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

/** The grid's columns on the container and the rows its cards take. */
function gridOf(container: HTMLElement) {
  const slot = container.querySelector<HTMLElement>(".ql-slot");
  const cards = container.querySelectorAll(".ql-card").length;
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
    const flat = { grid: null, text: null, cards: 5, rows: null };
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
        rows: gridSize > 3 ? 2 : 1,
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
        <OverlayCards result={ranked(n)} display={options({ mode: "grid", gridSize })} />,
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

  it("gives a crowded card's text one more line instead of a smaller font", () => {
    const rule = (selector: string) =>
      OVERLAY_CSS.split("\n").find((line) => line.includes(selector)) ?? "";
    expect(rule('[data-ql-dense="on"] .ql-card__why')).toContain("-webkit-line-clamp:2");
    expect(rule('[data-ql-dense="on"] .ql-card__why')).not.toContain("nowrap");
    expect(rule(".ql-card__name{-webkit-line-clamp:3}")).not.toBe("");
    const narrow = OVERLAY_CSS.match(/@container \(max-width:\d+px\)\{[^@]*/g) ?? [];
    expect(narrow).toHaveLength(2);
    for (const block of narrow) expect(block).not.toContain("font-size");
    expect(narrow[1]).toContain(':not([data-ql-text="beside"]) .ql-card--icon');
  });

  it("fits the grid's blocks to the area's height as well as its width", async () => {
    const view = await mount(
      <OverlayCards result={ranked(5)} display={options({ mode: "grid", gridSize: 6 })} />,
    );
    const slot = view.container.querySelector<HTMLElement>(".ql-slot");
    expect(slot?.getAttribute("data-ql-rows")).toBe("2");
    expect(slot?.style.getPropertyValue("--ql-rows")).toBe("2");
    expect(slot?.style.getPropertyValue("--ql-cols")).toBe("3");
    await view.unmount();
    const block = OVERLAY_CSS.split("\n").find((line) => line.includes("--ql-block:"));
    expect(block).toContain("100cqb");
    expect(OVERLAY_CSS).toContain('[data-ql-mode="grid"]{justify-content:center');
    expect(OVERLAY_CSS).toMatch(/\[data-ql-rows="2"\] \.ql-card__why\{-webkit-line-clamp:2\}/);
  });

  it("sets the native list on one block of the overlay surface", () => {
    const block = OVERLAY_CSS.split("\n").find((line) =>
      line.includes('[data-ql-mode="list"][data-ql-appearance="native"] .ql-items{'),
    );
    expect(block).toContain("background:var(--sh-surface-overlay)");
    expect(block).toContain("border-radius:var(--sh-radius-md)");
  });

  it("gives a game's name up to two lines in every layout", () => {
    const name = OVERLAY_CSS.split("\n").find((line) => line.includes(" .ql-card__name{font-"));
    expect(name).toContain("-webkit-line-clamp:2");
    expect(name).not.toContain("nowrap");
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

  it("draws the native look on the overlay card's own surface and the clean one flat", () => {
    const rules = OVERLAY_CSS.split("\n");
    const native = rules.filter((line) => line.includes('data-ql-appearance="native"'));
    expect(native.every((line) => line.includes('[data-ql-mode="list"]'))).toBe(true);
    const clean = rules.find((line) => line.includes('[data-ql-appearance="clean"] .ql-card{'));
    expect(clean).toContain("background:var(--sh-surface-raised)");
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
