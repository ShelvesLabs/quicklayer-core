import {
  type HostUiPort,
  ShProvider,
  type ShSettingsPort,
  type ShSettingValue,
} from "@shelveslabs/ui";
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import type { QamSection, TabSectionsPort } from "../../src/index";
import {
  createArt,
  createDisplay,
  displayOptions,
  type GameArt,
  nativeTabSections,
  PanelContent,
  viewsInEnglish,
} from "../../src/presentation/index";
import { flush } from "../helpers";
import { languages, startedEngine } from "./kit";
import { byText, click, mount } from "./render";

const settle = () => act(flush);

function onSettings(): ShSettingsPort {
  let values: Record<string, ShSettingValue> = {
    nativeIntegrations: true,
    nativePerformance: true,
    nativeQuickSettings: true,
    nativeConsent: "performance,quick-settings",
  };
  const listeners = new Set<(snapshot: typeof values) => void>();
  return {
    get: () => values,
    set(key, value) {
      values = { ...values, [key]: value };
      for (const listener of [...listeners]) listener(values);
      return { status: "ok" };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** Every place of every tab offered; the sections kept by id. */
function everyPlace() {
  const shown = new Map<string, QamSection>();
  const port: TabSectionsPort = {
    anchors: () => ({
      anchors: ["top", "before-overlay-level", "after-overlay-level", "end"],
      reasons: {},
    }),
    onChange: () => () => undefined,
    add(section) {
      shown.set(section.id, section);
      return { update: () => true, remove: () => void shown.delete(section.id) };
    },
  };
  return { port, shown };
}

/** The performance tab's section over an art reader that answers `found` for every game. */
async function withArt(found: GameArt) {
  const { engine } = await startedEngine("week-of-play");
  const { port, shown } = everyPlace();
  const asked: number[] = [];
  const art = createArt({
    source: {
      read: async (appId) => {
        asked.push(appId);
        return found;
      },
    },
  });
  const tabs = nativeTabSections({
    port,
    settings: onSettings(),
    engine,
    i18n: languages().i18n,
    name: "QuickLayer",
    pluginId: "quicklayer",
    art,
  });
  const view = await draw(shown, "performance");
  await settle();
  const end = async () => {
    await view.unmount();
    tabs.stop();
    await engine.dispose();
  };
  return { engine, asked, c: view.container, end };
}

const icons = (c: HTMLElement) =>
  [...c.querySelectorAll(".sh-row__icon .sh-icon-tile img")].map((img) => img.getAttribute("src"));

// The client's focus target, marked so a test can count the stops; a click is its A.
function Target(props: Record<string, unknown>) {
  return createElement(
    "div",
    {
      className: props.className,
      "data-stop": "",
      role: props.role,
      onClick: props.onActivate as (() => void) | undefined,
    },
    props.children as ReactNode,
  );
}

const CLIENT = { focus: { FocusTarget: Target } } as HostUiPort;

async function draw(shown: Map<string, QamSection>, id: string) {
  const content = shown.get(id)?.content as () => ReactElement;
  return mount(content());
}

describe("what the sections show in the client's tabs", () => {
  it("shows the running game with its session and today's time in the performance tab", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { port, shown } = everyPlace();
    const tabs = nativeTabSections({
      port,
      settings: onSettings(),
      engine,
      i18n: languages().i18n,
      name: "QuickLayer",
      pluginId: "quicklayer",
    });
    expect(shown.get("performance")?.label).toBe("QuickLayer");
    const view = await draw(shown, "performance");
    const text = view.container.textContent ?? "";
    expect(text).toContain(engine.current()?.name ?? "?");
    expect(text).toMatch(/so far/);
    expect(byText(view.container, "Today")).toBeDefined();
    await view.unmount();
    tabs.stop();
    await engine.dispose();
  });

  it("draws the running game's icon on its name's row, through the panel's art", async () => {
    const { engine, asked, c, end } = await withArt({
      icon: ["/icon/a.png", "/icon/b.png"],
      capsule: [],
    });
    expect(asked).toEqual([engine.current()?.appId]);
    const rows = c.querySelectorAll(".sh-row");
    expect(rows[0]?.querySelector(".sh-icon-tile")).not.toBeNull();
    expect(rows[1]?.querySelector(".sh-icon-tile")).toBeNull();
    expect(icons(c)).toEqual(["/icon/a.png"]);
    await act(async () => {
      c.querySelector(".ql-tab-icon")?.dispatchEvent(new Event("error"));
    });
    expect(icons(c)).toEqual(["/icon/b.png"]);
    await end();
  });

  it("keeps the icon's square empty when the game has no icon, never its cover", async () => {
    const { c, end } = await withArt({ icon: [], capsule: ["/cover/a.jpg"] });
    expect(c.querySelector(".sh-icon-tile")).not.toBeNull();
    expect(icons(c)).toEqual([]);
    await end();
  });

  it("draws the running game's row with no icon without an art reader", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { port, shown } = everyPlace();
    const tabs = nativeTabSections({
      port,
      settings: onSettings(),
      engine,
      i18n: languages().i18n,
      name: "QuickLayer",
      pluginId: "quicklayer",
    });
    const view = await draw(shown, "performance");
    expect(view.container.querySelector(".sh-row__icon")).toBeNull();
    await view.unmount();
    tabs.stop();
    await engine.dispose();
  });

  it("fits the performance and Quick Settings sections among the client's rows", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { port, shown } = everyPlace();
    const tabs = nativeTabSections({
      port,
      settings: onSettings(),
      engine,
      i18n: languages().i18n,
      name: "QuickLayer",
      pluginId: "quicklayer",
    });
    const performance = await draw(shown, "performance");
    const settings = await draw(shown, "quick-settings");
    const root = (c: HTMLElement) => c.querySelector(".sh-root");
    expect(root(performance.container)?.classList.contains("ql-tab-performance")).toBe(true);
    const kept = () => document.head.querySelector('style[data-sh-styles="quicklayer-tab"]');
    expect(kept()?.textContent).toContain(
      ":has(> .sh-section-rows > .ql-tab-performance){padding-inline:0;margin-top:var(--ql-tab-title-space)}",
    );
    expect(root(settings.container)?.classList.contains("ql-tab-performance")).toBe(false);
    expect(root(settings.container)?.classList.contains("ql-tab-quick-settings")).toBe(true);
    expect(kept()?.textContent).toContain(
      ".ql-tab-quick-settings{padding-bottom:var(--ql-tab-end-space)}",
    );
    await performance.unmount();
    await settings.unmount();
    expect(kept()).not.toBeNull();
    tabs.stop();
    await engine.dispose();
  });

  it("stacks the game's name and session time on one row, with today's time under it", async () => {
    const { engine, c, end } = await withArt({ icon: ["/icon/a.png"], capsule: [] });
    const rows = [...c.querySelectorAll(".sh-row")];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector(".sh-row__label")?.textContent).toBe(engine.current()?.name);
    expect(rows[0]?.querySelector(".sh-row__desc")?.textContent).toMatch(/so far/);
    expect(rows[0]?.querySelector(".sh-row__icon + .sh-row__text")).not.toBeNull();
    expect(rows[1]?.querySelector(".sh-row__label")?.textContent).toBe("Today");
    await end();
  });

  it("holds no focus stop in the performance tab, and keeps Quick Settings' switch", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { port, shown } = everyPlace();
    const tabs = nativeTabSections({
      port,
      settings: onSettings(),
      engine,
      i18n: languages().i18n,
      name: "QuickLayer",
      pluginId: "quicklayer",
      ui: CLIENT,
    });
    const performance = await draw(shown, "performance");
    const settings = await draw(shown, "quick-settings");
    expect(performance.container.querySelectorAll(".sh-row")).toHaveLength(2);
    expect(performance.container.querySelector("[data-stop], [tabindex]")).toBeNull();
    expect(settings.container.querySelector("[data-stop][role=switch]")).not.toBeNull();
    await performance.unmount();
    await settings.unmount();
    tabs.stop();
    await engine.dispose();
  });

  it("leaves out the focus stops of a port it inherits from the edition", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { port, shown } = everyPlace();
    const tabs = nativeTabSections({
      port,
      settings: onSettings(),
      engine,
      i18n: languages().i18n,
      name: "QuickLayer",
      pluginId: "quicklayer",
    });
    const content = shown.get("performance")?.content as () => ReactElement;
    const view = await mount(
      <ShProvider pluginId="edition" ui={CLIENT}>
        {content()}
      </ShProvider>,
    );
    expect(view.container.querySelectorAll(".sh-row")).toHaveLength(2);
    expect(view.container.querySelector("[data-stop]")).toBeNull();
    await view.unmount();
    tabs.stop();
    await engine.dispose();
  });

  it("opens from the running game's row what the panel's card opens", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { port, shown } = everyPlace();
    const opened: string[] = [];
    const openStats = () => void opened.push("stats");
    const tabs = nativeTabSections({
      port,
      settings: onSettings(),
      engine,
      i18n: languages().i18n,
      name: "QuickLayer",
      pluginId: "quicklayer",
      ui: CLIENT,
      openStats,
    });
    const tab = await draw(shown, "performance");
    const rows = tab.container.querySelectorAll(".sh-row");
    const stops = tab.container.querySelectorAll("[data-stop]");
    expect(stops).toHaveLength(1);
    expect(stops[0]).toBe(rows[0]);
    await click(stops[0]);
    const panel = await mount(
      <PanelContent
        engine={engine}
        display={createDisplay({ declared: displayOptions({}) })}
        name="QuickLayer"
        locale="en-US"
        t={viewsInEnglish}
        openStats={openStats}
      />,
    );
    await click(panel.container.querySelector(".sh-media-card"));
    expect(opened).toEqual(["stats", "stats"]);
    await panel.unmount();
    await tab.unmount();
    tabs.stop();
    await engine.dispose();
  });

  it("keeps the running game's row a stop through a port it inherits", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { port, shown } = everyPlace();
    const tabs = nativeTabSections({
      port,
      settings: onSettings(),
      engine,
      i18n: languages().i18n,
      name: "QuickLayer",
      pluginId: "quicklayer",
      openStats: () => undefined,
    });
    const content = shown.get("performance")?.content as () => ReactElement;
    const view = await mount(
      <ShProvider pluginId="edition" ui={CLIENT}>
        {content()}
      </ShProvider>,
    );
    const stops = view.container.querySelectorAll("[data-stop]");
    expect(stops).toHaveLength(1);
    expect(stops[0]?.querySelector(".sh-row__label")?.textContent).toBe(engine.current()?.name);
    await view.unmount();
    tabs.stop();
    await engine.dispose();
  });

  it("puts nothing in the notifications tab", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { port, shown } = everyPlace();
    const tabs = nativeTabSections({
      port,
      settings: onSettings(),
      engine,
      i18n: languages().i18n,
      name: "QuickLayer",
      pluginId: "quicklayer",
    });
    expect([...shown.values()].map((section) => section.tab)).toEqual([
      "performance",
      "quick-settings",
    ]);
    tabs.stop();
    await engine.dispose();
  });

  it("pauses and resumes the capture from Quick Settings, in the user's language", async () => {
    const { engine } = await startedEngine("first-run");
    const { port, shown } = everyPlace();
    const { i18n, change } = languages();
    const tabs = nativeTabSections({
      port,
      settings: onSettings(),
      engine,
      i18n,
      name: "QuickLayer",
      pluginId: "quicklayer",
    });
    const view = await draw(shown, "quick-settings");
    await click(view.container.querySelector("[role=switch]"));
    await settle();
    expect(engine.state.get().paused).toBe(true);
    await change("pt-BR");
    expect(byText(view.container, "Capturar")).toBeDefined();
    await view.unmount();
    tabs.stop();
    await engine.dispose();
  });
});
