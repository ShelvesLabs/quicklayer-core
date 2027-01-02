import { ShProvider, type ShSettingsPort, type ShSettingValue } from "@shelveslabs/ui";
import { act } from "react";
import { describe, expect, it } from "vitest";
import { createStore, type LeaseState, memoryKeyValue, type RecoveryState } from "../../src/index";
import {
  createCardsReload,
  type OwnTabPort,
  type UpdateFound,
  type UpdatesPort,
  createDisplay,
  hideGame,
  DEFAULT_SETTINGS,
  displayOptions,
  PanelContent,
  type PanelContentEngine,
  PanelIcon,
  PanelTitle,
  type PanelContentProps,
  panelSections,
  SECTIONS_KEY,
  SETTINGS_DECLARATION,
  FOOTER_CSS,
  viewsInEnglish,
} from "../../src/presentation/index";
import { flush, T0 } from "../helpers";
import { languages, startedEngine } from "./kit";
import { byText, click, mount } from "./render";

const t = viewsInEnglish;
const settle = () => act(flush);

function memorySettings(initial: Record<string, ShSettingValue> = {}): ShSettingsPort {
  let values: Record<string, ShSettingValue> = { ...DEFAULT_SETTINGS, ...initial };
  const listeners = new Set<(snapshot: typeof values) => void>();
  return {
    get: () => values,
    set(key, value) {
      values = { ...values, [key]: value };
      for (const listener of listeners) listener(values);
      return { status: "ok" };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

async function panel(
  engine: PanelContentEngine,
  more: Partial<PanelContentProps> = {},
  values: Record<string, ShSettingValue> = {},
) {
  const port = memorySettings(values);
  return mount(
    <ShProvider pluginId="panel" surface="qam">
      <PanelContent
        engine={engine}
        display={createDisplay({ declared: displayOptions(port.get()) })}
        settings={{ declaration: SETTINGS_DECLARATION, port, writable: true }}
        name="QuickLayer"
        locale="en-US"
        t={t}
        {...more}
      />
    </ShProvider>,
  );
}

const headers = (c: HTMLElement) =>
  [...c.querySelectorAll<HTMLElement>(".sh-collapsible")].map((section) => ({
    title: section.querySelector(".sh-collapsible__title")?.textContent,
    open: section.getAttribute("data-sh-open") === "true",
  }));

const toggle = (c: HTMLElement, title: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-collapsible__title")]
    .find((el) => el.textContent === title)
    ?.closest<HTMLElement>("[aria-expanded]");

function updatesPort(found: UpdateFound | null = null) {
  const dismissed: string[] = [];
  const opened: number[] = [];
  const port: UpdatesPort = {
    state: createStore({ found }),
    open: () => void opened.push(1),
    dismiss: (version) => void dismissed.push(version),
  };
  return Object.assign(port, { dismissed, opened });
}

const buttonOf = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-btn")].find((b) => b.textContent === text);

const ownTab = (offered: boolean): OwnTabPort => ({ state: createStore({ offered }) });

const press = (c: HTMLElement, id: string) =>
  click(c.querySelector(`[data-sh-setting=${id}] .sh-row`));

const loose = (c: HTMLElement, id: string) => {
  const setting = c.querySelector(`[data-sh-setting=${id}]`);
  return setting !== null && setting.closest(".sh-collapsible") === null;
};

describe("the panel", () => {
  it("opens Cards and leaves every other section closed, the retention on History's header", async () => {
    const { engine } = await startedEngine("first-run");
    const view = await panel(
      engine,
      { nativeAreas: ["performance"], updates: updatesPort(), ownTab: ownTab(true) },
      { showNotices: true, nativeIntegrations: true },
    );
    const c = view.container;
    expect(headers(c)).toEqual([
      { title: "Cards", open: true },
      { title: "Notifications", open: false },
      { title: "History", open: false },
      { title: "Advanced", open: false },
    ]);
    expect(toggle(c, "History")?.textContent).toContain("30 d");
    await click(toggle(c, "History"));
    expect(toggle(c, "History")?.textContent).not.toContain("30 d");
    await view.unmount();
    await engine.dispose();
  });

  it("offers the save reading where the edition runs it: one row while off, then a section", async () => {
    const { engine } = await startedEngine("first-run");
    const facts = {
      known: 0,
      installed: 0,
      checkedAt: null,
      checking: false,
      failed: false,
      erasing: false,
    };
    const saves = { list: { state: createStore(facts), checkNow: () => undefined } };
    const titles = (c: HTMLElement) => headers(c).map((header) => header.title);
    const none = await panel(engine, {}, { readSaves: true });
    expect(titles(none.container)).not.toContain("Saves");
    await none.unmount();
    const off = await panel(engine, { saves });
    expect(byText(off.container, "Read save progress")).toBeDefined();
    expect(titles(off.container)).not.toContain("Saves");
    await off.unmount();
    const values = { readSaves: true, savesAccepted: true, nativeIntegrations: true };
    const on = await panel(engine, { saves, nativeAreas: ["performance"] }, values);
    expect(headers(on.container).slice(-2)).toEqual([
      { title: "Saves", open: false },
      { title: "Advanced", open: false },
    ]);
    await on.unmount();
    await engine.dispose();
  });

  it("toggles a section from its header, which is a single stop, and leaves B to the client", async () => {
    const { engine } = await startedEngine("first-run");
    const view = await panel(engine);
    const c = view.container;
    const history = toggle(c, "History") as HTMLElement;
    expect(history.querySelectorAll("[tabindex], button")).toHaveLength(0);
    await click(history);
    expect(headers(c)[1]?.open).toBe(true);
    await act(async () => {
      history.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(headers(c)[1]?.open).toBe(true);
    await view.unmount();
    await engine.dispose();
  });

  it("remembers the sections per device and draws them so at the next showing", async () => {
    const kv = memoryKeyValue();
    const { engine } = await startedEngine("first-run");
    const first = await panel(engine, { sections: panelSections(kv) });
    await click(toggle(first.container, "Cards"));
    await click(toggle(first.container, "History"));
    await settle();
    await first.unmount();
    expect(await kv.get(SECTIONS_KEY)).toEqual({ cards: false, history: true });
    const sections = panelSections(kv);
    await settle();
    const again = await panel(engine, { sections });
    expect(headers(again.container)).toEqual([
      { title: "Cards", open: false },
      { title: "History", open: true },
      { title: "Manage data", open: false },
      { title: "Advanced", open: false },
    ]);
    await again.unmount();
    await engine.dispose();
  });

  it("keeps the notices, the statistics and the accounts out of every section", async () => {
    const { engine } = await startedEngine("first-run");
    const recovery = createStore<RecoveryState>({
      offer: { id: "a", createdAt: T0, bytes: 2048, made: "automatic" },
    });
    const accounts = ["a".repeat(32), "b".repeat(32)];
    const twoAccounts = { ...engine, recovery, accounts: () => accounts };
    const view = await panel(twoAccounts, {
      openStats: () => undefined,
      status: <span>The edition's line</span>,
    });
    const c = view.container;
    const outside = (text: string) => byText(c, text)?.closest(".sh-collapsible") === null;
    for (const text of [
      "Capture on",
      "The edition's line",
      "The history could not be read",
      "Statistics",
      "Accounts",
    ])
      expect(outside(text)).toBe(true);
    const order = [
      ...c.textContent.matchAll(
        /Capture on|The edition's line|could not be read|Statistics|Accounts/g,
      ),
    ];
    expect(order.map((m) => m[0])).toEqual([
      "Capture on",
      "The edition's line",
      "could not be read",
      "Statistics",
      "Accounts",
    ]);
    await view.unmount();
    await engine.dispose();
  });

  it("ends the cards' section with their reload, which stays without settings", async () => {
    const { engine } = await startedEngine("first-run");
    const view = await panel(engine, { reload: createCardsReload() });
    const c = view.container;
    const reload = buttonOf(c, "Reload the cards");
    const cards = toggle(c, "Cards")?.closest(".sh-collapsible");
    expect(cards?.querySelector(".sh-collapsible__content")?.lastElementChild).toBe(
      reload?.closest(".sh-btn"),
    );
    await click(toggle(c, "Cards"));
    expect(buttonOf(c, "Reload the cards")).toBeUndefined();
    await view.unmount();
    const plain = await panel(engine, { reload: createCardsReload(), settings: undefined });
    expect(buttonOf(plain.container, "Reload the cards")).toBeDefined();
    await plain.unmount();
    await engine.dispose();
  });

  it("insets the capture and the edition's lines like the rows below them", async () => {
    const { engine } = await startedEngine("first-run");
    const lease = createStore<{ readonly state: LeaseState | null }>({
      state: { held: false, holder: "hub" },
    });
    const view = await panel(engine, { lease, status: <span>The edition's line</span> });
    const block = view.container.querySelector<HTMLElement>(".sh-status")?.parentElement;
    expect(block?.style.padding).toBe("10px var(--sh-pad-x) 6px");
    expect(block?.textContent).toMatch(
      /^Capture on.*Recorded by another QuickLayer.*The edition's line$/,
    );
    await act(() => engine.setPaused(true));
    expect(block?.textContent).toMatch(/^Capture paused/);
    expect(block?.textContent).not.toContain("Recorded by another QuickLayer");
    await view.unmount();
    await engine.dispose();
  });

  it("hides the account choice with one account, and writes the pages' one choice", async () => {
    const { engine } = await startedEngine("first-run");
    const alone = await panel(engine);
    expect(byText(alone.container, "Accounts")).toBeUndefined();
    await alone.unmount();
    const other = "b".repeat(32);
    const view = await panel({ ...engine, accounts: () => ["a".repeat(32), other] });
    const c = view.container;
    await click(byText(c, "Accounts")?.closest(".sh-row"));
    await click(byText(c, "Another account 2")?.closest("[role=option]"));
    await settle();
    expect(engine.state.get().scope).toEqual({ account: other });
    await view.unmount();
    await engine.dispose();
  });

  it("puts the running game's card above everything else", async () => {
    const { engine } = await startedEngine("week-of-play");
    const opened: number[] = [];
    const view = await panel(engine, { openStats: () => opened.push(1) });
    const c = view.container;
    const card = c.querySelector(".sh-media-card");
    expect(card).not.toBeNull();
    expect(c.firstElementChild?.contains(card)).toBe(true);
    await click(card);
    expect(opened).toEqual([1]);
    await view.unmount();
    await engine.dispose();
  });

  it("draws a section down to one row as that row alone, and folds it again once it grows", async () => {
    const { engine } = await startedEngine("first-run");
    const view = await panel(engine, {}, { showCards: false });
    const c = view.container;
    expect(headers(c).map((h) => h.title)).toEqual(["History", "Advanced"]);
    for (const id of ["showCards", "showNotices"]) expect(loose(c, id)).toBe(true);
    await press(c, "showNotices");
    await press(c, "showCards");
    expect(headers(c).map((h) => h.title)).toEqual([
      "Cards",
      "Notifications",
      "History",
      "Advanced",
    ]);
    await view.unmount();
    await engine.dispose();
  });

  it("keeps the notices in their own section, each kind under the one switch", async () => {
    const { engine } = await startedEngine("first-run");
    const sections = panelSections();
    sections.keep("notices", true);
    const view = await panel(engine, { sections }, { showNotices: true });
    const c = view.container;
    const inNotices = (id: string) =>
      c
        .querySelector(`[data-sh-setting=${id}]`)
        ?.closest(".sh-collapsible")
        ?.querySelector(".sh-collapsible__title")?.textContent;
    for (const id of ["showNotices", "noticeDuration", "noticeBattery", "noticeSummary"])
      expect(inNotices(id)).toBe("Notifications");
    expect(c.querySelector("[data-sh-setting=noticeDurationMinutes]")).toBeNull();
    await press(c, "noticeDuration");
    expect(inNotices("noticeDurationMinutes")).toBe("Notifications");
    await view.unmount();
    await engine.dispose();
  });

  it("shows a newer version at the top, with the way to it and the way to leave it", async () => {
    const { engine } = await startedEngine("first-run");
    const updates = updatesPort({ version: "1.2.0" });
    const view = await panel(engine, { updates, openStats: () => undefined });
    const c = view.container;
    const banner = byText(c, "Update available — v1.2.0")?.closest(".sh-banner");
    expect(banner?.closest(".sh-collapsible")).toBeNull();
    expect(banner?.querySelector(".sh-banner__body")).toBeNull();
    const buttons = [...(banner?.querySelectorAll(".sh-btn-set > .sh-btn") ?? [])];
    expect(buttons.map((b) => b.textContent)).toEqual(["Download", "Dismiss"]);
    const order = [...c.textContent.matchAll(/Update available|Statistics/g)].map((m) => m[0]);
    expect(order).toEqual(["Update available", "Statistics"]);
    await click(buttons[0]);
    await click(buttons[1]);
    expect(updates.opened).toEqual([1]);
    expect(updates.dismissed).toEqual(["1.2.0"]);
    await act(() => updates.state.set({ found: null }));
    expect(byText(c, "Update available — v1.2.0")).toBeUndefined();
    await view.unmount();
    await engine.dispose();
  });

  it("leaves only the dismiss on a newer version the edition cannot open", async () => {
    const { engine } = await startedEngine("first-run");
    const updates = { ...updatesPort({ version: "1.2.0" }), open: undefined };
    const view = await panel(engine, { updates });
    const banner = byText(view.container, "Update available — v1.2.0")?.closest(".sh-banner");
    const buttons = [...(banner?.querySelectorAll(".sh-btn") ?? [])];
    expect(buttons.map((b) => b.textContent)).toEqual(["Dismiss"]);
    await click(buttons[0]);
    expect(updates.dismissed).toEqual(["1.2.0"]);
    await view.unmount();
    await engine.dispose();
  });

  it("marks the panel's icon while a newer version is out, in the language shown", async () => {
    const updates = updatesPort();
    const { i18n, change } = languages();
    const view = await mount(<PanelIcon icon={<svg />} updates={updates} i18n={i18n} />);
    const c = view.container;
    const icon = c.querySelector('[data-sh-surface="strip"] .sh-marked-icon[data-sh-size="strip"]');
    expect(icon?.querySelector("svg")).not.toBeNull();
    expect(c.querySelector(".sh-marked-icon__mark")).toBeNull();
    await act(() => updates.state.set({ found: { version: "1.2.0" } }));
    const mark = c.querySelector(".sh-dot.sh-marked-icon__mark");
    expect(mark?.getAttribute("data-sh-state")).toBe("update");
    expect(mark?.getAttribute("title")).toBe("Update available — v1.2.0");
    expect(c.querySelector(".sh-marked-icon__icon")?.hasAttribute("data-sh-cut")).toBe(true);
    expect(c.querySelector(".sh-sr-only")).toBeNull();
    await change("pt-BR");
    expect(c.querySelector(".sh-marked-icon__mark")?.getAttribute("title")).toBe(
      "Atualização disponível — v1.2.0",
    );
    await act(() => updates.state.set({ found: null }));
    expect(c.querySelector(".sh-marked-icon__mark")).toBeNull();
    await view.unmount();
  });

  it("offers the update rows and the own tab only with their ports, counting what left its default", async () => {
    const { engine } = await startedEngine("first-run");
    const none = await panel(engine);
    expect(byText(none.container, "Check for updates")).toBeUndefined();
    expect(byText(none.container, "Own tab (experimental)")).toBeUndefined();
    await none.unmount();
    const tab = ownTab(false);
    const view = await panel(engine, { updates: updatesPort(), ownTab: tab });
    const c = view.container;
    expect(loose(c, "checkUpdates")).toBe(false);
    expect(toggle(c, "Advanced")?.textContent).not.toMatch(/\d/);
    await act(() => tab.state.set({ offered: true }));
    await click(toggle(c, "Advanced"));
    expect(byText(c, "Beta channel")).toBeDefined();
    await press(c, "betaChannel");
    await press(c, "ownTab");
    await click(toggle(c, "Advanced"));
    expect(toggle(c, "Advanced")?.textContent).toContain("2");
    await click(toggle(c, "Advanced"));
    await press(c, "checkUpdates");
    expect(byText(c, "Beta channel")).toBeUndefined();
    await view.unmount();
    await engine.dispose();
  });

  it("counts on each closed section the switches away from their default, and only while closed", async () => {
    const { engine } = await startedEngine("first-run");
    const view = await panel(
      engine,
      {
        nativeAreas: ["performance", "quick-settings"],
        updates: updatesPort(),
        ownTab: ownTab(true),
      },
      {
        showCurrentSession: false,
        cardMode: "grid",
        showNotices: true,
        noticeBattery: true,
        noticeDurationMinutes: 90,
        betaChannel: true,
        nativeIntegrations: true,
        nativePerformance: true,
      },
    );
    const c = view.container;
    const count = (title: string) => toggle(c, title)?.querySelector(".sh-count")?.textContent;
    expect(count("Cards")).toBeUndefined();
    await click(toggle(c, "Cards"));
    expect(["Cards", "Notifications", "History", "Advanced"].map(count)).toEqual([
      "1",
      "2",
      "30 d",
      "3",
    ]);
    await click(toggle(c, "Notifications"));
    expect(count("Notifications")).toBeUndefined();
    await press(c, "noticeSummary");
    await click(toggle(c, "Notifications"));
    expect(count("Notifications")).toBe("3");
    await view.unmount();
    await engine.dispose();
  });

  it("counts none of the switches a section hides", async () => {
    const { engine } = await startedEngine("first-run");
    const view = await panel(engine, {}, { noticeBattery: true, noticeSummary: true });
    const c = view.container;
    expect(toggle(c, "Notifications")).toBeUndefined();
    expect(c.querySelector("[data-sh-setting=showNotices]")).not.toBeNull();
    expect(c.querySelector("[data-sh-setting=noticeBattery]")).toBeNull();
    await view.unmount();
    await engine.dispose();
  });

  it("lists the games hidden from the cards in Cards, each brought back from its row", async () => {
    const { engine } = await startedEngine("first-run");
    const port = memorySettings({ hiddenGames: "7,12" });
    hideGame(port, 30);
    hideGame(port, 7, false);
    const view = await mount(
      <ShProvider pluginId="panel" surface="qam">
        <PanelContent
          engine={engine}
          display={createDisplay({ declared: displayOptions(port.get()) })}
          settings={{ declaration: SETTINGS_DECLARATION, port, writable: true }}
          names={(appId) => (appId === 30 ? "Moss" : undefined)}
          name="QuickLayer"
          locale="en-US"
          t={t}
        />
      </ShProvider>,
    );
    const c = view.container;
    const cards = toggle(c, "Cards")?.closest(".sh-collapsible");
    const hidden = () =>
      [...(cards?.querySelectorAll(".sh-row") ?? [])]
        .filter((row) => row.textContent?.includes("Hidden from the cards"))
        .map((row) => row.querySelector(".sh-row__label")?.textContent);
    expect(hidden()).toEqual(["App 12", "Moss"]);
    expect(c.querySelector("[data-sh-setting=hiddenGames]")).toBeNull();
    const show = [...(cards?.querySelectorAll(".sh-btn") ?? [])].filter(
      (b) => b.textContent === "Show",
    );
    await click(show[0]);
    expect(port.get().hiddenGames).toBe("30");
    expect(hidden()).toEqual(["Moss"]);
    await view.unmount();
    await engine.dispose();
  });

  it("ends with the name and version given, and leaves the line out without one", async () => {
    const { engine } = await startedEngine("first-run");
    const view = await panel(engine, { version: "0.2.0", children: <p>More</p> });
    const line = view.container.querySelector(".ql-version");
    expect(line?.lastChild?.textContent).toBe("QuickLayer · Version 0.2.0");
    expect(line?.querySelector("style")?.textContent).toBe(FOOTER_CSS);
    expect(view.container.firstElementChild?.lastElementChild).toBe(line);
    await view.unmount();
    const none = await panel(engine);
    expect(none.container.querySelector(".ql-version")).toBeNull();
    await none.unmount();
    await engine.dispose();
  });

  it("draws the history's section without settings, from the capture's switch on", async () => {
    const { engine } = await startedEngine("first-run");
    const sections = panelSections();
    sections.keep("history", true);
    const view = await mount(
      <ShProvider pluginId="panel" surface="qam">
        <PanelContent
          engine={engine}
          display={createDisplay({ declared: displayOptions({}) })}
          sections={sections}
          name="QuickLayer"
          locale="en-US"
          t={t}
        />
      </ShProvider>,
    );
    const c = view.container;
    expect(headers(c)).toEqual([
      { title: "History", open: true },
      { title: "Manage data", open: false },
    ]);
    expect(c.querySelector("[data-sh-setting]")).toBeNull();
    expect(byText(c, "Capture")).toBeDefined();
    await view.unmount();
    await engine.dispose();
  });
});

describe("the panel's title", () => {
  it("names the product on one line, as the UI library draws a panel's title", async () => {
    const view = await mount(
      <ShProvider pluginId="panel" surface="qam">
        <PanelTitle name="QuickLayer" />
      </ShProvider>,
    );
    const row = view.container.querySelector(".sh-root > .sh-panel-title");
    expect(row?.querySelector(".sh-panel-title__name")?.textContent).toBe("QuickLayer");
    expect(row?.children).toHaveLength(1);
    await view.unmount();
  });
});
