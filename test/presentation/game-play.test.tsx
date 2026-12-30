import { type HostUiPort, ShProvider } from "@shelveslabs/ui";
import { act } from "react";
import { describe, expect, it } from "vitest";
import { type ContextCard, createEngine, DAY, HOUR, memoryKeyValue, MINUTE } from "../../src/index";
import { gamePlay, GamePlayView } from "../../src/presentation/game-play";
import {
  type CardActions,
  createArt,
  createCardsFocus,
  createDisplay,
  DEFAULT_DISPLAY,
  exactDuration,
  type GamePlay,
  OVERLAY_CSS,
  OverlayCardRoot,
  OverlayCards,
  QUICKLAYER_ID,
  viewsInEnglish,
} from "../../src/presentation/index";
import { flush, manualTime } from "../helpers";
import { languages, startedEngine } from "./kit";
import { click, mount } from "./render";

const t = viewsInEnglish;

const card = (appId: number, kind: "current" | "context" = "context"): ContextCard => ({
  kind,
  type: kind === "current" ? "current" : "recent",
  appId,
  name: `G${appId}`,
  score: 0.9,
  confidence: "high",
  evidence: [{ kind: "sessions-week", count: 2 }],
});
const ranking = (...cards: ContextCard[]) => ({ cards, considered: cards.length, suppressed: 0 });
const three = ranking(card(1, "current"), card(2), card(3));

const PLAY: GamePlay = {
  todayMs: 0,
  weekMs: 3 * HOUR + 5 * MINUTE,
  deviceMs: 41 * HOUR,
  sessions: 27,
  last: [
    { id: "a", start: Date.UTC(2026, 9, 13, 21, 10), activeMs: 100 * MINUTE, recent: true },
    { id: "b", start: Date.UTC(2026, 8, 14, 12, 0), activeMs: 52 * MINUTE, recent: false },
  ],
};

const panel = { ...DEFAULT_DISPLAY, mode: "panel" as const };

function recorded() {
  const asked: string[] = [];
  const actions: CardActions = {
    openDetail: (appId) => void asked.push(`detail ${appId}`),
    hide: () => undefined,
    onLeave: () => void asked.push("leave"),
  };
  return { asked, actions };
}

const COLUMN = ".sh-layer-flyout";
const column = (c: HTMLElement) => c.querySelector<HTMLElement>(COLUMN);
const cardsOf = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>(".ql-card")];
const linesOf = (c: Element | null) =>
  [...(c?.querySelectorAll(".sh-row") ?? [])].map((row) =>
    [".sh-row__label", ".sh-row__value"].map((part) => row.querySelector(part)?.textContent),
  );
const key = (el: Element | null | undefined, k: string) =>
  act(async () => {
    el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  });

function cardsWith(props: Partial<Parameters<typeof OverlayCards>[0]>, ui?: HostUiPort) {
  return (
    <ShProvider pluginId="cards" ui={ui}>
      <OverlayCards result={three} display={panel} play={() => PLAY} {...props} />
    </ShProvider>
  );
}

describe("a game's play beside the panel", () => {
  it("opens from A on a card, with the focus on its first line", async () => {
    const { asked, actions } = recorded();
    const view = await mount(cardsWith({ actions }));
    const c = view.container;
    expect(column(c)).toBeNull();
    await click(cardsOf(c)[1]);
    expect(asked).toEqual([]);
    expect(cardsOf(c)[1]?.getAttribute("aria-expanded")).toBe("true");
    expect(column(c)?.querySelector(".sh-section__title")?.textContent).toBe("G2");
    expect(column(c)?.querySelector(".sh-section__note")?.textContent).toBe(
      "Played twice this week",
    );
    expect(linesOf(column(c))).toEqual([
      ["Today", "—"],
      ["Week", "3 h 05 min"],
      ["Device", "41 h 00 min"],
      ["Sessions", "27"],
      ["Tue 9:10 PM", "1 h 40 min"],
      ["Sep 14", "52 min"],
    ]);
    expect(document.activeElement?.textContent).toBe("Today—");
    await view.unmount();
  });

  it("closes on B and on the panel's direction, back to its card and not to the menu", async () => {
    const { asked, actions } = recorded();
    const view = await mount(cardsWith({ actions }));
    const c = view.container;
    for (const press of ["Escape", "ArrowRight"]) {
      await click(cardsOf(c)[2]);
      await key(document.activeElement, press);
      expect(column(c)).toBeNull();
      expect(document.activeElement).toBe(cardsOf(c)[2]);
      expect(asked).toEqual([]);
    }
    await key(document.activeElement, "Escape");
    expect(asked).toEqual(["leave"]);
    await view.unmount();
  });

  it("closes on A on the card it is open from, and opens again on the next", async () => {
    const { asked, actions } = recorded();
    const view = await mount(cardsWith({ actions }));
    const c = view.container;
    await click(cardsOf(c)[1]);
    // A tap on the card takes the focus out of the column before it presses the card.
    await act(async () => cardsOf(c)[1]?.focus());
    await click(cardsOf(c)[1]);
    expect(column(c)).toBeNull();
    expect(document.activeElement).toBe(cardsOf(c)[1]);
    await click(cardsOf(c)[1]);
    expect(column(c)?.contains(document.activeElement)).toBe(true);
    expect(asked).toEqual([]);
    await view.unmount();
  });

  it("closes as the edition sends the focus to the cards again", async () => {
    const { actions } = recorded();
    const focus = createCardsFocus();
    const view = await mount(cardsWith({ actions, focus }));
    const c = view.container;
    await click(cardsOf(c)[2]);
    let entered = false;
    await act(async () => {
      entered = focus.focusCards();
    });
    expect(entered).toBe(true);
    expect(column(c)).toBeNull();
    expect(document.activeElement).toBe(cardsOf(c)[0]);
    await view.unmount();
    expect(focus.focusCards()).toBe(false);
  });

  it("closes as a card gives the focus back to the menu", async () => {
    const { asked, actions } = recorded();
    const view = await mount(cardsWith({ actions }));
    const c = view.container;
    for (const press of ["Escape", "ArrowRight"]) {
      await click(cardsOf(c)[1]);
      await act(async () => cardsOf(c)[1]?.focus());
      await key(cardsOf(c)[1], press);
      expect(column(c)).toBeNull();
    }
    expect(asked).toEqual(["leave", "leave"]);
    await view.unmount();
  });

  it("leads to the game's statistics", async () => {
    const { asked, actions } = recorded();
    const view = await mount(cardsWith({ actions }));
    await click(cardsOf(view.container)[1]);
    await click(column(view.container)?.querySelector(".sh-btn"));
    expect(asked).toEqual(["detail 2"]);
    await view.unmount();
  });

  it("opens the statistics from A in the other layouts, and without a play to read", async () => {
    const { asked, actions } = recorded();
    for (const mode of ["stack", "list", "grid"] as const) {
      const view = await mount(cardsWith({ actions, display: { ...panel, mode } }));
      await click(cardsOf(view.container)[1]);
      expect(column(view.container)).toBeNull();
      await view.unmount();
    }
    const bare = await mount(cardsWith({ actions, play: undefined }));
    await click(cardsOf(bare.container)[1]);
    expect(asked).toEqual(["detail 2", "detail 2", "detail 2", "detail 2"]);
    await bare.unmount();
  });

  it("goes with the panel: another layout, or the quiet note", async () => {
    const { actions } = recorded();
    const view = await mount(cardsWith({ actions }));
    const c = view.container;
    const draw = (props: Parameters<typeof cardsWith>[0]) =>
      act(async () => view.root.render(cardsWith({ actions, ...props })));
    await click(cardsOf(c)[1]);
    await draw({ display: DEFAULT_DISPLAY });
    expect(column(c)).toBeNull();
    await draw({});
    expect(column(c)).toBeNull();
    await click(cardsOf(c)[1]);
    await draw({ degraded: "paused" });
    await draw({});
    expect(column(c)).toBeNull();
    await view.unmount();
  });

  it("stays for a game that left the cards, and gives the focus to the first one", async () => {
    const { actions } = recorded();
    const view = await mount(cardsWith({ actions }));
    const c = view.container;
    await click(cardsOf(c)[2]);
    const result = ranking(card(1, "current"), card(2));
    await act(async () => view.root.render(cardsWith({ actions, result })));
    expect(column(c)?.querySelector(".sh-section__title")?.textContent).toBe("G3");
    await key(document.activeElement, "Escape");
    expect(document.activeElement).toBe(cardsOf(c)[0]);
    await view.unmount();
  });

  it("sets its name in from the top by twice the panel's inset, whatever room a title has", async () => {
    const view = await mount(cardsWith({ actions: recorded().actions }));
    await click(cardsOf(view.container)[1]);
    const title = column(view.container)?.querySelector(".sh-section__title");
    expect(title?.closest(".sh-section")?.className).toBe("sh-section ql-play-head");
    const head = `:where([data-sh-plugin="${QUICKLAYER_ID}"]) .sh-section.ql-play-head`;
    expect(OVERLAY_CSS.split("\n")).toEqual(
      expect.arrayContaining([
        `${head}{padding-block-start:calc(2 * var(--sh-layer-panel-inset))}`,
        `${head}>.sh-section__header{padding-block-start:0}`,
      ]),
    );
    await view.unmount();
  });

  it("darkens the game behind the cards only while they can take the focus", async () => {
    const dim = (c: HTMLElement) =>
      c.querySelector(".sh-card-layer")?.classList.contains("sh-card-layer--dim");
    const live = await mount(cardsWith({ actions: recorded().actions }));
    expect(dim(live.container)).toBe(true);
    await live.unmount();
    const still = await mount(cardsWith({}));
    expect(dim(still.container)).toBe(false);
    await still.unmount();
  });

  it("shows the game's name and banner above its first focusable line", async () => {
    const view = await mount(
      cardsWith({
        actions: recorded().actions,
        art: { 2: { capsule: [], icon: [], header: ["/b.jpg"] } },
      }),
    );
    await click(cardsOf(view.container)[1]);
    const parts = [".sh-section__title", "img", "[tabindex]"].map((s) =>
      column(view.container)?.querySelector(s),
    );
    const [name, banner, line] = parts;
    expect(parts.every(Boolean)).toBe(true);
    for (const above of [name, banner]) {
      expect(above?.compareDocumentPosition(line as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
    await view.unmount();
  });

  it("is not there while the cards cannot take the focus", async () => {
    const view = await mount(cardsWith({}));
    expect(cardsOf(view.container)[1]?.hasAttribute("tabindex")).toBe(false);
    expect(column(view.container)).toBeNull();
    await view.unmount();
  });

  it("shows the banner once it loads, and none with the pictures off", async () => {
    const { actions } = recorded();
    const art = { 2: { capsule: [], icon: [], header: ["/gone.jpg", "/banner.jpg"] } };
    const view = await mount(cardsWith({ actions, art }));
    const c = view.container;
    await click(cardsOf(c)[1]);
    const banner = () => column(c)?.querySelector("img");
    const tell = (type: "load" | "error") =>
      act(async () => {
        const image = banner();
        if (image) Object.defineProperty(image, "naturalWidth", { value: 460 });
        image?.dispatchEvent(new Event(type));
      });
    expect(banner()?.hidden).toBe(true);
    await tell("error");
    expect(banner()?.getAttribute("src")).toBe("/banner.jpg");
    await tell("load");
    expect(banner()?.hidden).toBe(false);
    const renewed = { 2: { capsule: [], icon: [], header: ["/gone.jpg", "/banner.jpg?c=2"] } };
    await act(async () => view.root.render(cardsWith({ actions, art: renewed })));
    expect(banner()?.getAttribute("src")).toBe("/banner.jpg?c=2");
    expect(banner()?.hidden).toBe(false);
    const display = { ...panel, icons: false };
    await act(async () => view.root.render(cardsWith({ actions, art, display })));
    expect(banner()).toBeNull();
    await view.unmount();
  });

  it("leaves out the last sessions of a game with only daily totals", async () => {
    const view = await mount(
      <ShProvider pluginId="cards">
        <GamePlayView
          appId={2}
          name="G2"
          reason=""
          candidates={[]}
          play={{ ...PLAY, last: [], sessions: 0, deviceMs: 0 }}
          tag="en-US"
          t={t}
          onOpenStats={() => undefined}
        />
      </ShProvider>,
    );
    expect(linesOf(view.container).map(([, value]) => value)).toEqual([
      "—",
      "3 h 05 min",
      "—",
      "—",
    ]);
    expect(view.container.textContent).not.toContain("Last sessions");
    await view.unmount();
  });
});

describe("a game's play, read from the engine", () => {
  it("is what the statistics page counts", async () => {
    const { engine } = await startedEngine("busy-month");
    const cards = engine.rankNow().cards;
    expect(cards.length).toBeGreaterThan(2);
    for (const { appId } of cards) {
      const play = gamePlay(engine, appId);
      const kept = engine.detail(appId, { from: 0, to: engine.today() });
      expect(play.todayMs).toBe(engine.detail(appId, "today").game?.activeMs ?? 0);
      expect(play.weekMs).toBe(engine.detail(appId, "week").game?.activeMs ?? 0);
      expect(play.deviceMs).toBe(kept.game?.activeMs);
      expect(play.sessions).toBe(kept.game?.sessions);
      const finished = kept.sessions.filter((s) => s.endReason !== "open");
      expect(play.last.map((s) => s.id)).toEqual(finished.slice(0, 3).map((s) => s.id));
    }
    await engine.dispose();
  });

  it("counts this device alone in its total, and any device in the week", async () => {
    const { engine } = await startedEngine("week-of-play");
    const own = engine.historyView()?.view.sessions.at(-1);
    if (!own) throw new Error("nothing played");
    const before = gamePlay(engine, own.appId);
    const end = own.start - HOUR;
    const session = { id: "x", appId: own.appId, start: end - HOUR, end, activeMs: HOUR };
    const plan = { origin: "notebook", sessions: [session], days: [], totals: [], leftOut: [] };
    expect(await engine.importPlan(plan)).toMatchObject({ sessions: 1 });
    const after = gamePlay(engine, own.appId);
    expect([after.deviceMs, after.sessions]).toEqual([before.deviceMs, before.sessions]);
    expect(after.weekMs).toBe(before.weekMs + HOUR);
    await engine.dispose();
  });

  it("tells a start of the last seven days from an earlier one", async () => {
    const { engine } = await startedEngine("busy-month");
    const today = engine.today();
    const starts = engine.rankNow().cards.flatMap((c) => gamePlay(engine, c.appId).last);
    expect(starts.length).toBeGreaterThan(0);
    for (const { start, recent } of starts)
      expect(recent).toBe(today - Math.floor(start / DAY) < 7);
    await engine.dispose();
  });

  it("is empty before the history opens", () => {
    const { clock, scheduler } = manualTime();
    const engine = createEngine({
      kv: memoryKeyValue(),
      storage: "memory",
      source: null,
      clock,
      scheduler,
    });
    expect(gamePlay(engine, 1)).toEqual({
      todayMs: 0,
      weekMs: 0,
      deviceMs: 0,
      sessions: 0,
      last: [],
    });
  });

  it("follows the language and the engine in the same mount", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { i18n, change } = languages();
    const { actions } = recorded();
    const view = await mount(
      <OverlayCardRoot
        engine={engine}
        display={createDisplay({ declared: panel })}
        art={createArt({ source: null })}
        i18n={i18n}
        actions={actions}
        focus={createCardsFocus()}
      />,
    );
    const c = view.container;
    await click(cardsOf(c)[0]);
    const appId = engine.rankNow().cards[0]?.appId ?? 0;
    const today = exactDuration(gamePlay(engine, appId).todayMs, t);
    expect(linesOf(column(c))[0]).toEqual(["Today", today]);
    await change("pt-BR");
    expect(linesOf(column(c)).map(([label]) => label)).toEqual(
      expect.arrayContaining(["Hoje", "Semana", "Aparelho", "Sessões"]),
    );
    expect(column(c)?.textContent).toContain("Abrir estatísticas");
    await act(() => engine.purge());
    await act(flush);
    expect(column(c)).toBeNull();
    await view.unmount();
    await engine.dispose();
  });
});
