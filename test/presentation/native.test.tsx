import {
  ShProvider,
  type ShSectionMemory,
  type ShSettingsPort,
  type ShSettingValue,
} from "@shelveslabs/ui";
import { describe, expect, it } from "vitest";
import type { NativeArea, Notice, TabSectionState, TabSections } from "../../src/index";
import {
  backupSettings,
  NATIVE_SECTION,
  NativeSection,
  noticeText,
  type PanelSettings,
  panelSections,
  SETTINGS_DECLARATION,
  viewsInEnglish,
} from "../../src/presentation/index";
import { byText, click, mount } from "./render";
import { act } from "react";

const t = viewsInEnglish;

function nativeSettings(initial: Record<string, ShSettingValue> = {}, writable = true) {
  let values = { ...initial };
  const writes: string[] = [];
  const listeners = new Set<(snapshot: typeof values) => void>();
  const port: ShSettingsPort = {
    get: () => values,
    set(key, value) {
      writes.push(`${key}=${value}`);
      values = { ...values, [key]: value };
      for (const listener of listeners) listener(values);
      return { status: "ok" };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const settings: PanelSettings = { declaration: SETTINGS_DECLARATION, port, writable };
  return { settings, writes };
}

const row = (c: HTMLElement, label: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-row")].find((r) => r.textContent?.startsWith(label));

const button = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-btn")].find((b) => b.textContent === text);

/** The section open, as the user left it. */
function opened(): ShSectionMemory {
  const sections = panelSections();
  sections.keep("native", true);
  return sections;
}

async function section(
  settings: PanelSettings,
  areas: readonly NativeArea[] = ["performance"],
  more: { sections?: ShSectionMemory; tabs?: TabSections } = {},
) {
  return mount(
    <ShProvider pluginId="panel" surface="qam">
      <NativeSection
        settings={settings}
        areas={areas}
        sections={more.sections ?? opened()}
        tabs={more.tabs}
        locale="en-US"
        t={t}
      />
    </ShProvider>,
  );
}

/** Sections in the client's tabs, at the states the test sets. */
function tabStates(initial: Partial<Record<NativeArea, TabSectionState>>) {
  let now = { ...initial };
  const listeners = new Set<() => void>();
  const tabs: TabSections = {
    state: (area) => now[area] ?? "live",
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    stop: () => undefined,
  };
  const set = (next: Partial<Record<NativeArea, TabSectionState>>) =>
    act(() => {
      now = { ...now, ...next };
      for (const listener of [...listeners]) listener();
    });
  return { tabs, set };
}

describe("the native integrations section", () => {
  it("draws nothing without an offered area", async () => {
    const view = await section(nativeSettings().settings, []);
    expect(view.container.textContent).toBe("");
    await view.unmount();
  });

  it("asks before the master turns an area on, and cancel writes nothing", async () => {
    const { settings, writes } = nativeSettings();
    const view = await section(settings);
    await click(row(view.container, "Native integrations"));
    expect(byText(view.container, "Turn on native integrations?")).toBeDefined();
    await click(button(view.container, "Cancel"));
    expect(writes).toEqual([]);
    expect(byText(view.container, "Turn on native integrations?")).toBeUndefined();
    await view.unmount();
  });

  it("writes the consent, the area and the master on accept, then draws the area's switch", async () => {
    const { settings, writes } = nativeSettings();
    const view = await section(settings);
    await click(row(view.container, "Native integrations"));
    await click(button(view.container, "Turn on"));
    expect(writes).toEqual([
      "nativeConsent=performance",
      "nativePerformance=true",
      "nativeIntegrations=true",
    ]);
    expect(row(view.container, "Performance tab")).toBeDefined();
    await view.unmount();
  });

  it("brings the switches back without asking once the areas are accepted", async () => {
    const { settings, writes } = nativeSettings({
      nativeConsent: "performance",
      nativePerformance: false,
    });
    const view = await section(settings);
    await click(row(view.container, "Native integrations"));
    expect(writes).toEqual(["nativeIntegrations=true"]);
    await click(row(view.container, "Performance tab"));
    expect(writes).toEqual(["nativeIntegrations=true", "nativePerformance=true"]);
    await view.unmount();
  });

  it("never draws the consent and draws the rows disabled without a write", async () => {
    const { settings, writes } = nativeSettings({ nativeIntegrations: true }, false);
    const view = await section(settings);
    expect(byText(view.container, "Accepted areas")).toBeUndefined();
    await click(row(view.container, "Native integrations"));
    expect(writes).toEqual([]);
    await view.unmount();
  });

  it("is the master's row alone while it is off, and a section that starts closed once on", async () => {
    const { settings } = nativeSettings({ nativeConsent: "performance" });
    const view = await section(settings, ["performance"], { sections: panelSections() });
    const c = view.container;
    expect(c.querySelector(".sh-collapsible")).toBeNull();
    expect(row(c, "Native integrations")).toBeDefined();
    await click(row(c, "Native integrations"));
    expect(c.querySelector(".sh-collapsible")?.getAttribute("data-sh-open")).toBe("false");
    expect(row(c, "Performance tab")).toBeUndefined();
    await view.unmount();
  });

  it("asks for every tab area the master turns on, each named in the consent", async () => {
    const { settings, writes } = nativeSettings();
    const view = await section(settings, ["performance", "notifications", "quick-settings"]);
    await click(row(view.container, "Native integrations"));
    const asked = view.container.textContent ?? "";
    expect(asked).toContain("Performance tab: the game running now");
    expect(asked).toContain("Notifications tab: the last session");
    expect(asked).toContain("Quick Settings tab: pausing and resuming the capture");
    await click(button(view.container, "Turn on"));
    expect(writes).toEqual([
      "nativeConsent=performance,notifications,quick-settings",
      "nativePerformance=true",
      "nativeNotifications=true",
      "nativeQuickSettings=true",
      "nativeIntegrations=true",
    ]);
    await view.unmount();
  });

  it("says under a tab's switch why its section is not in the tab", async () => {
    const { settings } = nativeSettings({
      nativeIntegrations: true,
      nativePerformance: true,
      nativeNotifications: true,
      nativeConsent: "performance,notifications",
    });
    const { tabs, set } = tabStates({ performance: "idle", notifications: "waiting" });
    const view = await section(settings, ["performance", "notifications"], { tabs });
    const c = view.container;
    expect(byText(c, "Shows while a game runs")).toBeDefined();
    expect(byText(c, "Waiting for the tab")).toBeDefined();
    await set({ performance: "live", notifications: "failed" });
    expect(byText(c, "Shows while a game runs")).toBeUndefined();
    expect(byText(c, "It could not be shown; turn it off and on to try again")).toBeDefined();
    await set({ performance: "deciding" });
    expect(byText(c, "Waiting to know which QuickLayer records play here")).toBeDefined();
    await view.unmount();
  });

  it("stays out of a full backup", () => {
    const { settings, writes } = nativeSettings();
    backupSettings(settings.port).set({ nativeIntegrations: true, nativeConsent: "performance" });
    expect(writes).toEqual([]);
  });

  it("is declared apart, every field off or at its value by default, the notices not among them", () => {
    expect(SETTINGS_DECLARATION.sections.some((s) => s.id === NATIVE_SECTION.id)).toBe(false);
    const defaults = Object.fromEntries(NATIVE_SECTION.fields.map((f) => [f.id, f.default]));
    expect(defaults).toEqual({
      nativeIntegrations: false,
      nativeNotices: false,
      nativePerformance: false,
      nativeNotifications: false,
      nativeQuickSettings: false,
      nativeConsent: "",
    });
    const kept = NATIVE_SECTION.fields.find((f) => f.id === "nativeNotices");
    expect(kept?.shownWhen).toEqual({ field: "nativeNotices", is: [] });
  });
});

describe("the notices' texts", () => {
  const MINUTE = 60_000;
  const cases: readonly [Notice, { title: string; body: string }][] = [
    [
      { kind: "duration", appId: 7, name: "Moss", activeMs: 60 * MINUTE },
      { title: "Moss", body: "Playing for 1 h" },
    ],
    [
      { kind: "battery", appId: 7, level: 20 },
      { title: "App 7", body: "Battery at 20% and not charging" },
    ],
    [
      { kind: "summary", appId: 7, name: "Moss", activeMs: 40 * MINUTE, weekMs: 300 * MINUTE },
      { title: "Moss", body: "Played 40 min, 5 h this week" },
    ],
    [
      { kind: "save-failed" },
      { title: "QuickLayer", body: "The last session could not be saved on this device" },
    ],
  ];

  it.each(cases)("word each kind with its title", (notice, text) => {
    expect(noticeText(notice, t, "QuickLayer")).toEqual(text);
  });
});
