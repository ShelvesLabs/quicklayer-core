import { type HostUiPort, ShProvider } from "@shelveslabs/ui";
import { act, createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { CardType, ContextCard } from "../../src/index";
import {
  type ArtSource,
  CARD_MODES,
  type CardActions,
  type CardMode,
  createArt,
  createDisplay,
  DEFAULT_DISPLAY,
  type DisplayOptions,
  GRID_SIZES,
  type GridSize,
  createCardsReload,
  OverlayCardRoot,
  OVERLAY_CSS,
  OverlayCards,
  QUICKLAYER_ID,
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

const NAME = ".sh-layer-card__name";
const SCOPE = `:where([data-sh-plugin="${QUICKLAYER_ID}"])`;
const CLEAN_PANEL = `${SCOPE} .ql-layer[data-ql-appearance="clean"] .ql-slot[data-sh-arrange="panel"]{`;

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

/** The grid's columns on the arrangement and the rows the cards under the leading one take. */
function gridOf(container: HTMLElement) {
  const slot = container.querySelector<HTMLElement>(".ql-slot");
  const cards = container.querySelectorAll(".ql-card:not([data-sh-featured])").length;
  const columns = Number(slot?.style.getPropertyValue("--sh-layer-cols"));
  const rows = Number(slot?.style.getPropertyValue("--sh-layer-rows"));
  return { cards, columns, rows };
}

async function layout(display: DisplayOptions) {
  const view = await mount(<OverlayCards result={five} display={display} />);
  const slot = view.container.querySelector(".ql-slot");
  const shown = {
    mode: slot?.getAttribute("data-sh-arrange"),
    text: slot?.getAttribute("data-sh-text") ?? null,
    cards: view.container.querySelectorAll(".ql-card").length,
    rows: display.mode === "grid" ? gridOf(view.container).rows : null,
    lead: slot?.hasAttribute("data-sh-featured"),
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

async function denseOf(mode: CardMode, n: number) {
  const view = await mount(<OverlayCards result={ranked(n)} display={options({ mode })} />);
  const dense = view.container.querySelector(".ql-slot")?.hasAttribute("data-sh-dense");
  await view.unmount();
  return dense;
}

const lines = (css: string) => css.split("\n");

describe("overlay cards", () => {
  it("previews the forced layouts up to the mode's capacity", async () => {
    for (const forced of ["compact", "800p", "1080p"] as const) {
      const view = await mount(<OverlayCards result={five} layout={forced} />);
      expect(view.container.querySelector(".ql-layer")?.getAttribute("data-ql-layout")).toBe(
        forced,
      );
      expect(view.container.querySelectorAll(".ql-card")).toHaveLength(5);
      await view.unmount();
    }
    expect(quietText(none, "paused")).toMatch(/paused/);
    expect(quietText(none, "capture-unavailable")).toMatch(/not available/);
    expect(quietText({ ...none, empty: "thin-evidence" }, null)).toMatch(/Not enough play/);
  });

  it("lays the cards out by mode: the stack, the list, the panel and every grid size", async () => {
    const flat = { text: null, cards: 5, rows: null, lead: true };
    expect(await layout(options({ mode: "stack" }))).toEqual({ mode: "stack", ...flat });
    expect(await layout(options({ mode: "list" }))).toEqual({ mode: "list", ...flat });
    expect(await layout(options({ mode: "panel" }))).toEqual({ mode: "panel", ...flat });
    const sizes: GridSize[] = [2, 3, 4, 6];
    const grids = sizes.flatMap((gridSize) =>
      (["beside", "below"] as const).map((gridText) => ({ gridSize, gridText })),
    );
    for (const { gridSize, gridText } of grids)
      expect(await layout(options({ mode: "grid", gridSize, gridText }))).toEqual({
        mode: "grid",
        text: gridText,
        cards: Math.min(gridSize, 5),
        // The running game's card takes a row of its own above them.
        rows: gridSize > 4 ? 2 : 1,
        lead: true,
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
    for (const mode of CARD_MODES)
      expect(await iconsOf(options({ mode, icons: false }), art)).toEqual([]);
  });

  it("shows the picture chosen for the layout, or the kind's icon", async () => {
    const art = {
      3: { capsule: ["/3/cover.jpg"], icon: ["/3/icon.jpg"], header: ["/3/banner.jpg"] },
    };
    const third = async (patch: Partial<DisplayOptions>) => (await iconsOf(options(patch), art))[2];
    expect(await third({ mode: "stack", picture: "cover" })).toBe("/3/cover.jpg");
    expect(await third({ mode: "list", listPicture: "banner" })).toBe("/3/banner.jpg");
    expect(await third({ mode: "grid", gridSize: 6, gridPicture: "banner" })).toBe("/3/banner.jpg");
    expect(await third({ mode: "grid", gridSize: 6, gridPicture: "icon" })).toBe("/3/icon.jpg");
    // Each layout's choice holds in that layout alone.
    expect(await third({ mode: "stack", gridPicture: "banner" })).toBe("/3/icon.jpg");
    expect(await third({ mode: "stack", listPicture: "cover" })).toBe("/3/icon.jpg");
    expect(await third({ mode: "list", picture: "cover" })).toBe("/3/icon.jpg");
    expect(await third({ mode: "list", gridPicture: "banner" })).toBe("/3/icon.jpg");
    expect(await third({ mode: "panel", panelPicture: "cover" })).toBe("/3/cover.jpg");
    expect(await third({ mode: "panel", picture: "cover" })).toBe("/3/icon.jpg");
    expect(await third({ mode: "stack", panelPicture: "cover" })).toBe("/3/icon.jpg");
    expect(await third({ mode: "stack", picture: "kind" })).toBe("streak");
    expect(await third({ mode: "grid", gridSize: 6, gridPicture: "kind" })).toBe("streak");
  });

  it("names a game by the client when its sessions have no name, by its id when nothing does", async () => {
    const nameless = { ...five, cards: fiveCards.map(({ name: _n, ...card }) => card) };
    const names = (appId: number) => (appId === 2 ? "Birch Hollow" : undefined);
    const view = await mount(<OverlayCards result={nameless} names={names} />);
    const shown = [...view.container.querySelectorAll(NAME)].map((n) => n.textContent);
    expect(shown.slice(0, 3)).toEqual(["App 1", "Birch Hollow", "App 3"]);
    await view.unmount();
    const named = await mount(<OverlayCards result={five} names={() => "Other"} />);
    expect(named.container.querySelector(NAME)?.textContent).toBe("G0");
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
      const view = await mount(
        <OverlayCards result={others(n)} display={options({ mode: "grid", gridSize })} />,
      );
      const grid = gridOf(view.container);
      expect([grid.cards, grid.columns, grid.rows]).toEqual([n, ...(expected[n] ?? [])]);
      await view.unmount();
    }
  });

  it("makes four to six cards dense everywhere but in the grid, never fewer", async () => {
    const cases = (["stack", "list", "panel"] as const).flatMap((mode) =>
      [1, 2, 3, 4, 5, 6].map((n) => ({ mode, n })),
    );
    for (const { mode, n } of cases) expect(await denseOf(mode, n)).toBe(n >= 4);
    expect(await denseOf("grid", 6)).toBe(false);
  });

  it("leaves the heading off a recent game's grid block, and keeps it elsewhere", async () => {
    const titlesIn = async (display: DisplayOptions) => {
      const view = await mount(<OverlayCards result={ranked(3)} display={display} />);
      const titles = [...view.container.querySelectorAll(".ql-card")].map(
        (card) => card.querySelector(".sh-layer-card__title")?.textContent ?? null,
      );
      await view.unmount();
      return titles;
    };
    expect(await titlesIn(options({ mode: "grid", gridSize: 4 }))).toEqual([
      "Current session",
      null,
      null,
    ]);
    for (const mode of ["stack", "list", "panel"] as const)
      expect(await titlesIn(options({ mode }))).toEqual([
        "Current session",
        "Recently",
        "Recently",
      ]);
  });

  it("hides a crowded card's title but the running game's", async () => {
    const view = await mount(<OverlayCards result={ranked(5)} />);
    const titles = [...view.container.querySelectorAll(".ql-card")].map(
      (card) => card.querySelector(".sh-layer-card__title")?.textContent ?? null,
    );
    expect(titles).toEqual(["Current session", null, null, null, null]);
    await view.unmount();
  });

  it("sets the library's card layer from QuickLayer's tokens where the looks change them", () => {
    const set = lines(OVERLAY_CSS)
      .filter((line) => line.startsWith(`${SCOPE} .ql-layer{--sh-layer-`))
      .flatMap((line) => line.slice(line.indexOf("{") + 1, -1).split(";"));
    expect(set.length).toBeGreaterThan(20);
    expect(set.filter((pair) => !/^--sh-layer-[\w-]+:var\(--ql-[\w-]+[,)]/.test(pair))).toEqual([]);
  });

  it("takes the cards' widths from the library's card layer", () => {
    const widths = [
      "stack-width",
      "list-width",
      "lead-width",
      "block-max",
      "lead-grid-min",
      "panel-width",
    ];
    for (const name of widths) {
      const token = lines(OVERLAY_CSS).find((line) => line.startsWith(`--ql-${name}:`));
      expect(token).toMatch(/^--ql-[\w-]+:var\(--sh-layer-[\w-]+\);$/);
    }
  });

  it("draws the featured card's picture as large as the others in the folded panel", () => {
    const folded = `${SCOPE} .ql-slot[data-sh-folded]`;
    expect(lines(OVERLAY_CSS)).toContain(`${folded}{--sh-layer-media-featured:var(--ql-icon)}`);
    expect(lines(OVERLAY_CSS)).toContain(
      `${folded}[data-sh-dense]{--sh-layer-media-featured:var(--ql-icon-dense)}`,
    );
  });

  it("fits a grid block's name and reason in two lines each, as wide as the block", () => {
    const grid = `${SCOPE} .ql-slot[data-sh-arrange="grid"]`;
    expect(lines(OVERLAY_CSS)).toContain(`${grid} .sh-layer-card__text{align-self:stretch}`);
    const clamp = lines(OVERLAY_CSS).find((line) =>
      line.startsWith(`${grid} :is(.sh-layer-card__name,.sh-layer-card__detail){`),
    );
    expect(clamp).toContain("-webkit-line-clamp:2");
    expect(clamp).toContain("white-space:normal");
    expect(OVERLAY_CSS.match(/-webkit-line-clamp/g)).toHaveLength(1);
  });

  it("draws the running game's row in the list on the list's own background", () => {
    expect(lines(OVERLAY_CSS)).toContain("--ql-lead-bg-list:transparent;");
    expect(lines(OVERLAY_CSS)).toContain(
      `${SCOPE} .ql-slot[data-sh-arrange="list"]{--sh-layer-featured-bg:var(--ql-lead-bg-list)}`,
    );
    expect(lines(OVERLAY_CSS)).toContain("--ql-lead-bg:var(--sh-layer-featured-bg);");
  });

  it("draws the clean look flat but for the running game's card", () => {
    const clean = lines(OVERLAY_CSS).find((line) => line.includes('[data-ql-appearance="clean"]{'));
    expect(clean).toContain("--ql-card-bg:var(--ql-card-bg-clean)");
    expect(OVERLAY_CSS).toContain(
      '[data-ql-appearance="clean"] .ql-card:not(.ql-card--current){--sh-layer-card-shadow:var(--ql-card-shadow-clean)}',
    );
    expect(clean).toContain("--ql-layer-bg:var(--ql-layer-bg-clean)");
    expect(OVERLAY_CSS).not.toMatch(/(?<![\w-])inset/);
  });

  it("draws a line at the panel's edge in the clean look alone", () => {
    const clean = lines(OVERLAY_CSS).find((line) => line.includes('[data-ql-appearance="clean"]{'));
    expect(clean).toContain("--ql-panel-line:var(--ql-panel-line-clean)");
    expect(lines(OVERLAY_CSS)).toContain("--ql-panel-line:var(--sh-layer-panel-line);");
  });

  it("draws the native panel's background in the menu's own colour", () => {
    expect(lines(OVERLAY_CSS)).toContain("--ql-panel-bg:var(--sh-qam-bg);");
  });

  it("covers what is behind the cards in the native stack alone", () => {
    const css = lines(OVERLAY_CSS);
    expect(css).toContain("--ql-card-bg:var(--sh-layer-card-bg);");
    expect(css).toContain("--ql-layer-bg:var(--sh-layer-list-bg);");
    expect(css).toContain("--ql-card-bg-stack:var(--sh-qam-bg);");
    expect(css.filter((line) => line.includes("var(--ql-card-bg-stack)"))).toEqual([
      `${SCOPE} .ql-layer:not([data-ql-appearance="clean"]) .ql-slot[data-sh-arrange="stack"]{--sh-layer-card-bg:var(--ql-card-bg-stack)}`,
    ]);
  });

  it("rounds the opened card of the list as the one with the focus", () => {
    const opened = `${SCOPE} .ql-slot[data-sh-arrange="list"] .ql-card[aria-expanded="true"]`;
    expect(OVERLAY_CSS).toContain(
      `${opened}{border-top-color:var(--ql-list-divider-opened);border-radius:var(--sh-look-radius-sm,var(--ql-radius-sm))}`,
    );
  });

  it("starts the cards and the column beside them at the same height in the list and the grid", () => {
    const both = ':is([data-sh-arrange="list"],[data-sh-arrange="grid"])';
    expect(OVERLAY_CSS).toContain(
      `.ql-slot${both}[data-sh-opened]>.sh-card-arrangement__items{translate:`,
    );
    const play = lines(OVERLAY_CSS).find((line) => line.includes(".ql-slot.ql-play{"));
    expect(play).toContain("align-items:flex-start");
  });

  it("gives the text a stronger shadow in the clean panel alone", () => {
    const strong = lines(OVERLAY_CSS).filter((line) =>
      line.includes("var(--ql-panel-text-shadow-clean)"),
    );
    expect(strong).toHaveLength(1);
    expect(strong[0]?.startsWith(CLEAN_PANEL)).toBe(true);
    expect(lines(OVERLAY_CSS)).toContain("--ql-list-text-shadow:0 1px 3px rgba(0,0,0,.7);");
  });

  it("puts a header over the panel's cards only with a background", async () => {
    const headerIn = async (props: Partial<Parameters<typeof OverlayCards>[0]>) => {
      const view = await mount(
        <OverlayCards result={five} display={options({ mode: "panel" })} {...props} />,
      );
      const header = view.container.querySelector(".sh-card-panel__header");
      const parts = [...(header?.children ?? [])].map((part) => part.textContent);
      await view.unmount();
      return parts;
    };
    expect(await headerIn({})).toEqual([]);
    expect(await headerIn({ panel: { wide: true } })).toEqual([]);
    expect(await headerIn({ panel: { filled: true } })).toEqual(["QuickLayer", "G0 is open"]);
    expect(await headerIn({ panel: { filled: true }, result: others(3) })).toEqual(["QuickLayer"]);
    expect(await headerIn({ panel: { filled: true }, result: none })).toEqual(["QuickLayer"]);
  });

  it("marks how the panel is drawn on the layer, and nothing in the other layouts", async () => {
    const drawn = async (mode: CardMode, panel?: { filled?: boolean; wide?: boolean }) => {
      const view = await mount(
        <OverlayCards result={five} display={options({ mode })} panel={panel} />,
      );
      const html = view.container.innerHTML;
      const mark = view.container.querySelector(".ql-layer")?.getAttribute("data-ql-panel");
      await view.unmount();
      return { html, mark };
    };
    const both = { filled: true, wide: true };
    expect((await drawn("panel")).mark).toBeNull();
    expect((await drawn("panel", { filled: true })).mark).toBe("filled");
    expect((await drawn("panel", both)).mark).toBe("filled wide");
    for (const mode of ["stack", "list", "grid"] as const)
      expect((await drawn(mode, both)).html).toBe((await drawn(mode)).html);
  });

  it("draws the filled native panel on the client's ground", async () => {
    const groundOf = async (appearance: "native" | "clean", filled: boolean) => {
      const display = options({ mode: "panel", appearance });
      const view = await mount(<OverlayCards result={five} display={display} panel={{ filled }} />);
      const ground = view.container.querySelector("[data-sh-ground]");
      await view.unmount();
      return ground?.getAttribute("data-sh-ground");
    };
    expect(await groundOf("native", true)).toBe("client");
    expect(await groundOf("native", false)).toBeUndefined();
    expect(await groundOf("clean", true)).toBeUndefined();
  });

  it("shows the quiet note alone in the panel", async () => {
    const view = await mount(<OverlayCards result={none} display={options({ mode: "panel" })} />);
    const cards = view.container.querySelectorAll(".sh-card-panel .ql-card");
    expect(cards).toHaveLength(1);
    expect(cards[0]?.classList.contains("ql-quiet")).toBe(true);
    await view.unmount();
  });

  it("sets a game's name and the reason on one line each, to move while the card has the focus", async () => {
    const view = await mount(<OverlayCards result={ranked(1)} />);
    const card = view.container.querySelector(".ql-card");
    for (const part of [NAME, ".sh-layer-card__detail"]) {
      expect(card?.querySelector(part)?.classList.contains("sh-scrolling-text")).toBe(true);
    }
    expect(card?.querySelector(NAME)?.textContent).toBe("G0");
    await view.unmount();
  });

  it("marks the layer with the look", async () => {
    for (const appearance of ["native", "clean"] as const) {
      const view = await mount(<OverlayCards result={five} display={options({ appearance })} />);
      const layer = view.container.querySelector(".ql-layer");
      expect(layer?.getAttribute("data-ql-appearance")).toBe(appearance);
      await view.unmount();
    }
  });

  it("leads with the running game's card in every mode", async () => {
    for (const mode of CARD_MODES) {
      const view = await mount(
        <OverlayCards result={five} display={options({ mode, gridSize: 6 })} />,
      );
      const cards = [...view.container.querySelectorAll(".ql-card")];
      expect(cards[0]?.hasAttribute("data-sh-featured")).toBe(true);
      expect(cards[0]?.classList.contains("ql-card--current")).toBe(true);
      expect(cards.filter((card) => card.hasAttribute("data-sh-featured"))).toHaveLength(1);
      await view.unmount();
    }
  });

  it("counts the grid's columns without the running game's card, and leads with none without it", async () => {
    const view = await mount(
      <OverlayCards result={five} display={options({ mode: "grid", gridSize: 6 })} />,
    );
    expect(gridOf(view.container)).toEqual({ cards: 4, columns: 2, rows: 2 });
    await view.unmount();
    for (const mode of CARD_MODES) {
      const plain = await mount(<OverlayCards result={others(3)} display={options({ mode })} />);
      expect(plain.container.querySelector("[data-sh-featured]")).toBeNull();
      await plain.unmount();
    }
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
    expect(view.container.querySelector(".ql-layer")?.hasAttribute("inert")).toBe(true);
    const names = [...view.container.querySelectorAll(NAME)].map((n) => n.textContent);
    expect(names[0]).toBe("Sunpatch Farm");
    expect(
      view.container.querySelector(".ql-card--current .sh-layer-card__detail")?.textContent,
    ).toBe("42 min so far");
    expect(reads.length).toBe(names.length);
    expect(view.container.querySelector("img")?.getAttribute("src")).toBe("/art/910006.jpg");
    await view.unmount();
    await engine.dispose();
  });

  it("leaves its rules in the document between showings, and adds none the next time", async () => {
    const { engine } = await startedEngine("week-of-play");
    const art = createArt({ source: artSource([]) });
    const display = createDisplay({ declared: DEFAULT_DISPLAY });
    const { i18n } = languages();
    const css = ".sh-root{--library:1}";
    const element = (
      <OverlayCardRoot engine={engine} display={display} art={art} i18n={i18n} css={css} />
    );
    const styles = () => [...document.head.querySelectorAll("style")].map((el) => el.textContent);
    const first = await mount(element);
    await first.unmount();
    expect(styles()).toEqual(expect.arrayContaining([css, OVERLAY_CSS]));
    const changes: MutationRecord[] = [];
    const seen = new MutationObserver((records) => changes.push(...records));
    seen.observe(document.head, { childList: true, subtree: true, attributes: true });
    const again = await mount(element);
    await again.unmount();
    await act(flush);
    seen.disconnect();
    expect(changes).toEqual([]);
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
    expect(view.container.querySelector(".ql-layer")?.getAttribute("data-ql-state")).toBe("quiet");
    await view.unmount();
    await thin.engine.dispose();
    const busy = await rootOver("busy-month");
    const paused = await mount(busy.element);
    await act(() => busy.engine.setPaused(true));
    expect(paused.container.querySelector(`.ql-quiet ${NAME}`)?.textContent).toMatch(/paused/);
    await paused.unmount();
    await busy.engine.dispose();
  });

  it("follows a language change and the display options in the same mount", async () => {
    const { element, change, display, engine } = await rootOver("busy-month");
    const view = await mount(element);
    await change("pt-BR");
    expect(view.container.querySelector(".sh-layer-card__title")?.textContent).toBe("Sessão atual");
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
      ...engine,
      rankNow: () => {
        if (broken) throw new Error("drawing failed");
        return engine.rankNow();
      },
    };
    const { i18n } = languages();
    const errors: unknown[] = [];
    const onGiveUp = vi.fn();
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
        onGiveUp={onGiveUp}
      />
    );
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = await mount(element);
    await act(flush);
    expect(errors).toHaveLength(1);
    expect(view.container.querySelectorAll(".ql-card").length).toBeGreaterThan(0);
    expect(onGiveUp).not.toHaveBeenCalled();
    broken = true;
    await act(async () => engine.state.set({ revision: engine.state.get().revision + 1 }));
    expect(errors).toHaveLength(2);
    expect(view.container.querySelector(".ql-slot")).toBeNull();
    expect(onGiveUp).toHaveBeenCalledOnce();
    quiet.mockRestore();
    await view.unmount();
    await engine.dispose();
  });

  it("leaves the cards out for a moment on a reload, also after a failure", async () => {
    const { engine, art, display } = await rootOver("week-of-play");
    let failing = true;
    const flaky = {
      ...engine,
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
    vi.useFakeTimers();
    await act(async () => reload.reload());
    expect(view.container.querySelector(".ql-layer")).toBeNull();
    await act(async () => vi.advanceTimersByTime(300));
    expect(view.container.querySelectorAll(".ql-card").length).toBeGreaterThan(0);
    const first = view.container.querySelector(".ql-slot");
    await act(async () => reload.reload());
    expect(view.container.querySelector(".ql-layer")).toBeNull();
    await act(async () => vi.advanceTimersByTime(299));
    expect(view.container.querySelector(".ql-layer")).toBeNull();
    await act(async () => vi.advanceTimersByTime(1));
    expect(view.container.querySelector(".ql-slot")).not.toBeNull();
    expect(view.container.querySelector(".ql-slot")).not.toBe(first);
    vi.useRealTimers();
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
    play: (appId, running) => void asked.push(`${running ? "back" : "play"} ${appId}`),
    hide: (appId) => void asked.push(`hide ${appId}`),
    onLeave: () => void asked.push("leave"),
  };
  return { asked, actions };
}

const CANCEL = 1;

// B as the client sends it: the press goes up through the stops until one takes it, and a stop
// that did not take it may still answer the cancel callback.
function cancel(props: Record<string, unknown>, e: KeyboardEvent) {
  let taken = false;
  const onButtonDown = props.onButtonDown as ((evt: unknown) => void) | undefined;
  const onCancel = props.onCancelButton as (() => void) | undefined;
  onButtonDown?.({ detail: { button: CANCEL }, stopPropagation: () => (taken = true) });
  if (!taken) onCancel?.();
  if (taken || onCancel) e.stopPropagation();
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
      onKeyDown: (e: KeyboardEvent) => e.key === "Escape" && cancel(props, e),
    },
    props.children as ReactNode,
  );
}

const CLIENT = { focus: { FocusTarget: Target, buttonCodes: { CANCEL } } } as HostUiPort;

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
    for (const mode of CARD_MODES) {
      const { actions } = recordedActions();
      const view = await focusable(
        <OverlayCards result={five} display={options({ mode, gridSize: 6 })} actions={actions} />,
      );
      expect(view.container.querySelector(".ql-layer")?.hasAttribute("inert")).toBe(false);
      const stops = [...view.container.querySelectorAll(".ql-card[tabindex]")];
      expect(stops).toHaveLength(5);
      expect(stops[0]?.hasAttribute("data-sh-featured")).toBe(true);
      await view.unmount();
    }
    const inert = await mount(<OverlayCards result={five} />);
    expect(inert.container.querySelector(".ql-layer")?.hasAttribute("inert")).toBe(true);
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

  it("keep the panel scrolled while the edition keeps the focus on the card", async () => {
    const { actions } = recordedActions();
    const answers = [false, true, undefined];
    const leaving = { ...actions, onLeave: () => answers.shift() };
    const view = await focusable(
      <OverlayCards result={five} display={options({ mode: "panel" })} actions={leaving} />,
    );
    const list = view.container.querySelector(".sh-card-arrangement__items") as HTMLElement;
    const last = [...view.container.querySelectorAll(".ql-card[tabindex]")].at(-1);
    const placed: number[] = [];
    for (const name of ["ArrowRight", "ArrowRight", "Escape"]) {
      list.scrollTop = 120;
      await key(last, name);
      placed.push(list.scrollTop);
    }
    expect(placed).toEqual([120, 0, 0]);
    await view.unmount();
  });

  it("leave the grid by Right only from its right column", async () => {
    const { asked, actions } = recordedActions();
    const grid = options({ mode: "grid", gridSize: 6 });
    const view = await focusable(
      <OverlayCards result={ranked(6)} display={grid} actions={actions} />,
    );
    // The running game's row, then 3 + 2 under it.
    const stops = view.container.querySelectorAll(".ql-card[tabindex]");
    for (const at of [1, 2, 4]) await key(stops[at], "ArrowRight");
    expect(asked).toEqual([]);
    for (const at of [0, 3, 5]) await key(stops[at], "ArrowRight");
    expect(asked).toEqual(["leave", "leave", "leave"]);
    await view.unmount();
  });

  it("give the focus back once on the client's B", async () => {
    const { asked, actions } = recordedActions();
    const view = await focusable(<OverlayCards result={five} actions={actions} />, CLIENT);
    await key(view.container.querySelectorAll(".ql-card")[1], "Escape");
    expect(asked).toEqual(["leave"]);
    await view.unmount();
  });

  it("take no focus from a client that lends its focus without its button codes", async () => {
    const { actions } = recordedActions();
    const cards = <OverlayCards result={five} actions={actions} />;
    for (const buttonCodes of [undefined, {}]) {
      const view = await focusable(cards, { focus: { FocusTarget: Target, buttonCodes } });
      expect(view.container.querySelector(".ql-layer")?.hasAttribute("inert")).toBe(true);
      expect(view.container.querySelector(".ql-card[tabindex]")).toBeNull();
      await view.unmount();
    }
    const view = await focusable(cards, CLIENT);
    expect(view.container.querySelector(".ql-layer")?.hasAttribute("inert")).toBe(false);
    await view.unmount();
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
    expect(asked).toEqual(["back 1", "hide 2", "game 3", "detail 4"]);
    await view.unmount();
  });

  it("offer playing only the games the edition can play now", async () => {
    const actions = { ...recordedActions().actions, canPlay: (appId: number) => appId === 2 };
    const entriesOf = async (at: number) => {
      const view = await focusable(<OverlayCards result={five} actions={actions} />, CLIENT);
      const card = view.container.querySelectorAll(".ql-card")[at];
      await act(async () => card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })));
      const items = [...view.container.querySelectorAll("[role=menuitem]")];
      await view.unmount();
      return items.map((item) => item.textContent);
    };
    expect(await entriesOf(0)).not.toContain("Back to the game");
    expect(await entriesOf(1)).toContain("Play");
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

// A size for the element the cards fill, and the size changes the page tells.
function sized(width: number, height: number) {
  const observers: { changed: () => void; stopped: boolean }[] = [];
  class Sizes {
    private readonly entry: { changed: () => void; stopped: boolean };
    constructor(changed: () => void) {
      this.entry = { changed, stopped: false };
      observers.push(this.entry);
    }
    observe() {}
    disconnect() {
      this.entry.stopped = true;
    }
  }
  const size = { width, height };
  const spies = [
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => size.width),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => size.height),
  ];
  vi.stubGlobal("ResizeObserver", Sizes);
  const resize = (w: number, h: number) =>
    act(async () => {
      Object.assign(size, { width: w, height: h });
      for (const observer of observers) observer.changed();
    });
  const restore = () => {
    for (const spy of spies) spy.mockRestore();
    vi.unstubAllGlobals();
  };
  return { observers, resize, restore };
}

describe("the space the cards fill", () => {
  it("fills the element it is drawn in and follows its size", async () => {
    const page = sized(916, 712);
    const view = await mount(<OverlayCards result={five} />);
    const box = () => view.container.querySelector<HTMLElement>(".sh-card-layer")?.parentElement;
    const placed = () => [box()?.style.left, box()?.style.width, box()?.style.height];
    expect(placed()).toEqual(["0px", "916px", "712px"]);
    await page.resize(1556, 992);
    expect(placed()).toEqual(["0px", "1556px", "992px"]);
    await page.resize(410, 600);
    expect(placed()).toEqual(["0px", "410px", "600px"]);
    await view.unmount();
    expect(page.observers.every((observer) => observer.stopped)).toBe(true);
    page.restore();
  });

  it("holds the layer's box in that element", () => {
    const rule = lines(OVERLAY_CSS).find((line) => line.includes("contain:layout"));
    expect(rule).toBe(`${SCOPE} .ql-layer{height:100%;contain:layout}`);
  });

  it("start with shrinking Reentry on the running game's card, or with opening it again", async () => {
    const { actions } = recordedActions();
    const asked: string[] = [];
    const run = { shrink: () => asked.push("shrink"), reopen: () => asked.push("reopen") };
    const cardsWith = (open: boolean) => (
      <ShProvider pluginId="cards" ui={CLIENT}>
        <OverlayCards
          result={five}
          actions={actions}
          reentry={{ appId: 1, open, start: 0, past: { end: 0, activeMs: 0, sessions: 1 } }}
          reentryActions={run}
        />
      </ShProvider>
    );
    const view = await mount(cardsWith(true));
    const c = view.container;
    const options = async (card: number) => {
      const stop = c.querySelectorAll(".ql-card")[card];
      await act(async () => stop?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })));
      return [...c.querySelectorAll<HTMLElement>("[role=menuitem]")];
    };
    const [other] = await options(1);
    expect(other?.textContent).toBe("See in QuickLayer");
    await click(other);
    const shown = await options(0);
    expect(shown.slice(0, 2).map((item) => item.textContent)).toEqual([
      "Shrink Reentry",
      "See in QuickLayer",
    ]);
    await click(shown[0]);
    await act(async () => view.root.render(cardsWith(false)));
    const [again] = await options(0);
    expect(again?.textContent).toBe("Open Reentry");
    await click(again);
    expect(asked).toEqual(["shrink", "reopen"]);
    await view.unmount();
  });
});
