import type { ShSettingsPort, ShSettingValue } from "@shelveslabs/ui";
import { act, type ReactElement } from "react";
import { describe, expect, it } from "vitest";
import type { QamSection, TabSectionsPort } from "../../src/index";
import { nativeTabSections } from "../../src/presentation/index";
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
    anchors: () => ({ anchors: ["top", "after-overlay-level", "end"], reasons: {} }),
    onChange: () => () => undefined,
    add(section) {
      shown.set(section.id, section);
      return { update: () => true, remove: () => void shown.delete(section.id) };
    },
  };
  return { port, shown };
}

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
    expect(byText(view.container, "Pausar a captura")).toBeDefined();
    await view.unmount();
    tabs.stop();
    await engine.dispose();
  });
});
