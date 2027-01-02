import { describe, expect, it } from "vitest";
import type { ContextCard } from "../../src/index";
import type { CardActions, GamePlay, OverlayCardsProps } from "../../src/presentation/index";
import { drawCards, EVERY_MODE, MODES, RESULT } from "./draw-cards";
import { click, key } from "./render";

const NEVER: GamePlay = { todayMs: 0, weekMs: 0, deviceMs: 0, sessions: 0, last: [] };

const textsOf = (cards: readonly HTMLElement[]) =>
  cards.map((shown) =>
    [".sh-layer-card__name", ".sh-layer-card__detail"]
      .map((part) => shown.querySelector(part)?.textContent)
      .filter(Boolean)
      .join(" / "),
  );

describe("a game's play in the cards' own layout", () => {
  it.each(["stack", "list"] as const)(
    "gives each time a row of one card in the %s",
    async (mode) => {
      const view = await drawCards(mode);
      await click(view.card(1));
      const play = view.column()?.querySelector(".ql-play");
      expect(play?.getAttribute("data-sh-arrange")).toBe("list");
      const labels = view.inside().map((row) => row.getAttribute("aria-label"));
      expect(labels.slice(1, -2)).toEqual([
        "Today: 1 h 20 min",
        "Week: 6 h 05 min",
        "Device: 48 h 00 min",
        "Sessions: 57",
        "Tue 9:10 PM: 1 h 20 min",
      ]);
      await view.unmount();
    },
  );

  it("leads each block with its value in the grid", async () => {
    const view = await drawCards("grid");
    await click(view.card(1));
    expect(textsOf(view.inside())).toEqual([
      "G2 / Played twice this week",
      "1 h 20 min / Today",
      "6 h 05 min / Week",
      "48 h 00 min / Device",
      "57 / Sessions",
      "Back",
      "Open statistics",
    ]);
    await view.unmount();
  });

  it("shows a dash for what was not played", async () => {
    const view = await drawCards("stack", { play: () => NEVER });
    await click(view.card(1));
    expect(textsOf(view.inside()).slice(1, -2)).toEqual([
      "Today—",
      "Week—",
      "Device—",
      "Sessions—",
    ]);
    await view.unmount();
  });

  it("shows the banner where the game has one", async () => {
    const art = { 2: { capsule: [], icon: [], header: ["/b.jpg"] } };
    const view = await drawCards("stack", { art });
    await click(view.card(1));
    expect(view.inside()[0]?.querySelector("img")?.getAttribute("src")).toBe("/b.jpg");
    await view.draw({ art: {} });
    expect(view.inside()[0]?.querySelector("img")).toBeNull();
    await view.unmount();
  });
});

describe.each(MODES)("the play over the cards of the %s", (mode) => {
  it("holds the focus, and B and Right give it back to the same card", async () => {
    const view = await drawCards(mode);
    for (const name of ["Escape", "ArrowRight"]) {
      await click(view.card(1));
      expect(document.activeElement).toBe(view.inside()[0]);
      await key(document.activeElement, name);
      expect(view.column()).toBeNull();
      expect(document.activeElement).toBe(view.card(1));
      expect(view.asked).toEqual([]);
    }
    await key(document.activeElement, "Escape");
    expect(view.asked).toEqual(["leave"]);
    await view.unmount();
  });

  it("ends with the way to the statistics, and only that leads away", async () => {
    const view = await drawCards(mode);
    await click(view.card(1));
    for (const fact of view.inside().slice(0, -2)) await click(fact);
    expect(view.asked).toEqual([]);
    expect(view.column()).not.toBeNull();
    await click(view.inside().at(-1));
    expect(view.asked).toEqual(["detail 2"]);
    await view.unmount();
  });
});

describe.each(EVERY_MODE)("the running game opened in the %s", (mode) => {
  const running = (canPlay: boolean) => {
    const [first, ...rest] = RESULT.cards;
    const played: string[] = [];
    const actions: CardActions = {
      openDetail: () => undefined,
      hide: () => undefined,
      onLeave: () => undefined,
      play: (appId, isRunning) => void played.push(`${appId} ${isRunning}`),
      canPlay: () => canPlay,
    };
    const result = { ...RESULT, cards: [{ ...(first as ContextCard), kind: "current" }, ...rest] };
    return { played, props: { actions, result } as Partial<OverlayCardsProps> };
  };
  const find = (view: Awaited<ReturnType<typeof drawCards>>, text: string) =>
    [...(view.column()?.querySelectorAll<HTMLElement>(".ql-card, .sh-btn") ?? [])].find(
      (shown) => shown.textContent === text,
    );

  it("offers the way back to it before the statistics, and no other game's", async () => {
    const { played, props } = running(true);
    const view = await drawCards(mode, props);
    await click(view.card(0));
    const resume = find(view, "Back to the game");
    const stats = find(view, "Open statistics") as Node;
    expect(resume?.compareDocumentPosition(stats)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await click(resume);
    expect(played).toEqual(["1 true"]);
    await key(document.activeElement, "Escape");
    await click(view.card(1));
    expect(view.column()).not.toBeNull();
    expect(find(view, "Back to the game")).toBeUndefined();
    await view.unmount();
  });

  it("leaves it out where the edition cannot go back now", async () => {
    const view = await drawCards(mode, running(false).props);
    await click(view.card(0));
    expect(find(view, "Back to the game")).toBeUndefined();
    await view.unmount();
  });
});

describe.each(MODES)("a way back by touch in the %s", (mode) => {
  it("closes the column that covers the cards", async () => {
    const view = await drawCards(mode);
    await click(view.card(1));
    await click(view.findBack());
    expect(view.column()).toBeNull();
    expect(document.activeElement).toBe(view.card(1));
    expect(view.asked).toEqual([]);
    await view.unmount();
  });
});

it.each(EVERY_MODE)("gives the focus back once as all the cards of the %s go", async (mode) => {
  const gone: Partial<OverlayCardsProps>[] = [
    { degraded: "paused" },
    { result: { ...RESULT, cards: [] } },
  ];
  for (const change of gone) {
    const view = await drawCards(mode);
    await click(view.card(1));
    expect(view.column()?.contains(document.activeElement)).toBe(true);
    await view.draw(change);
    expect(view.asked).toEqual(["leave"]);
    await view.unmount();
  }
});

describe.each(EVERY_MODE)("the cards of the %s going with their layout", (mode) => {
  it.each(EVERY_MODE.filter((other) => other !== mode))(
    "give the focus back once, for the %s",
    async (other) => {
      const view = await drawCards(mode);
      await click(view.card(1));
      await view.draw({ degraded: "paused" }, other);
      expect(view.asked).toEqual(["leave"]);
      await view.unmount();
    },
  );
});
