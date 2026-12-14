import { ShProvider, type ShSettingsPort, type ShSettingValue } from "@shelveslabs/ui";
import { act, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { createStore, type Engine, type KeyValue, type LeaseState } from "../../src/index";
import {
  CaptureStatus,
  createDisplay,
  DEFAULT_SETTINGS,
  DeclaredSettings,
  LeaseStatus,
  displayOptions,
  type HistoryFiles,
  PrivacySection,
  ReloadCards,
  createCardsReload,
  SETTINGS_DECLARATION,
  sizeText,
  StatsRow,
  viewsInEnglish,
} from "../../src/presentation/index";
import { flush } from "../helpers";
import { folderDisk, rowNamed } from "./disk";
import { startedEngine } from "./kit";
import { byText, click, mount } from "./render";

const t = viewsInEnglish;
const settle = () => act(flush);

function inProvider(children: ReactNode) {
  return (
    <ShProvider pluginId="panel" surface="qam">
      {children}
    </ShProvider>
  );
}

/** The edition's settings in memory: every write is taken, or refused for `refuse`. */
function memorySettings(refuse = "") {
  let values: Record<string, ShSettingValue> = { ...DEFAULT_SETTINGS };
  const listeners = new Set<(snapshot: typeof values) => void>();
  const port: ShSettingsPort = {
    get: () => values,
    set(key, value) {
      if (key === refuse) return { status: "refused", reason: "locked" };
      values = { ...values, [key]: value };
      for (const listener of listeners) listener(values);
      return { status: "ok" };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  return { port, values: () => values };
}

const button = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-btn")].find((b) => b.textContent === text);

/** A place for restore points whose writes all fail, as a full disk. */
const unwritable: KeyValue = {
  get: async () => undefined,
  set: async () => {
    throw new Error("disk full");
  },
  remove: async () => undefined,
};

async function privacy(engine: Engine, files?: HistoryFiles) {
  return mount(
    inProvider(<PrivacySection engine={engine} name="QuickLayer" files={files} t={t} />),
  );
}

describe("panel pieces", () => {
  it("says the capture's state with the sessions of the last 30 days", async () => {
    const { engine } = await startedEngine("week-of-play");
    const view = await mount(inProvider(<CaptureStatus engine={engine} t={t} />));
    expect(byText(view.container, "Capture on")).toBeDefined();
    expect(byText(view.container, "9 sessions in the last 30 days")).toBeDefined();
    await act(() => engine.setPaused(true));
    expect(byText(view.container, "Capture paused")).toBeDefined();
    await view.unmount();
    await engine.dispose();
  });

  it("opens the statistics from its row", async () => {
    const opened: number[] = [];
    const view = await mount(inProvider(<StatsRow t={t} onOpen={() => opened.push(1)} />));
    await click(byText(view.container, "Statistics")?.closest(".sh-row"));
    expect(opened).toEqual([1]);
    await view.unmount();
  });

  it("draws each declared setting once, the mode on the Cards title, each only while it means something", async () => {
    const settings = memorySettings();
    const display = createDisplay({ declared: displayOptions(settings.values()) });
    const view = await mount(
      inProvider(
        <DeclaredSettings
          settings={{ declaration: SETTINGS_DECLARATION, port: settings.port, writable: true }}
          display={display}
          locale="en-US"
          t={t}
        />,
      ),
    );
    const marked = () =>
      [...view.container.querySelectorAll("[data-sh-setting]")]
        .map((el) => el.getAttribute("data-sh-setting"))
        .sort();
    const titles = () =>
      [...view.container.querySelectorAll(".sh-section__title")].map((el) => el.textContent);
    const all = Object.keys(DEFAULT_SETTINGS);
    const without = (...ids: string[]) => all.filter((id) => !ids.includes(id)).sort();
    const set = (id: string, value: ShSettingValue) => act(() => void settings.port.set(id, value));
    expect(marked()).toEqual(without("gridSize", "gridText", "gridPicture"));
    expect(titles()).toEqual(["Cards", "Look", "History"]);
    await click(byText(view.container, "Grid")?.closest("button"));
    expect(settings.values().cardMode).toBe("grid");
    expect(marked()).toEqual(without("cardPicture"));
    await set("showIcons", false);
    expect(marked()).toEqual(without("cardPicture", "gridPicture"));
    await set("showCards", false);
    expect(marked()).toEqual(["minSessionMinutes", "retentionDays", "showCards"]);
    expect(titles()).toEqual(["Cards", "History"]);
    await view.unmount();
  });

  it("shows the history's size beside how long it is kept", async () => {
    const { engine } = await startedEngine("week-of-play");
    const settings = memorySettings();
    const display = createDisplay({ declared: displayOptions(settings.values()) });
    const view = await mount(
      inProvider(
        <DeclaredSettings
          settings={{ declaration: SETTINGS_DECLARATION, port: settings.port, writable: true }}
          display={display}
          locale="en-US"
          t={t}
          history={engine}
        />,
      ),
    );
    const size = byText(view.container, "History size")?.closest(".sh-row");
    expect(size?.previousElementSibling?.getAttribute("data-sh-setting")).toBe("retentionDays");
    expect(size?.textContent).toMatch(/^History size\d+ kB$/);
    await view.unmount();
    await engine.dispose();
  });

  it("writes a size in kilobytes, then megabytes with one decimal", () => {
    expect(sizeText(120, "en-US")).toBe("1 kB");
    expect(sizeText(312_400, "en-US")).toBe("312 kB");
    expect(sizeText(2_450_000, "pt-BR")).toBe("2,5 MB");
  });

  it("reports a refused mode and draws every field disabled when not writable", async () => {
    const settings = memorySettings("cardMode");
    const refused: string[] = [];
    const display = createDisplay({ declared: displayOptions({}) });
    const draw = (writable: boolean) => (
      <DeclaredSettings
        settings={{
          declaration: SETTINGS_DECLARATION,
          port: settings.port,
          writable,
          onRefused: (id, reason) => refused.push(`${id} ${reason}`),
        }}
        display={display}
        locale="pt-BR"
        t={t}
      />
    );
    const view = await mount(inProvider(draw(true)));
    expect(byText(view.container, "Cartões")).toBeDefined();
    await click(byText(view.container, "List")?.closest("button"));
    expect(refused).toEqual(["cardMode locked"]);
    await view.unmount();
    const locked = await mount(inProvider(draw(false)));
    const fields = [...locked.container.querySelectorAll("[data-sh-setting]")];
    // The grid's own settings are left out in the stacked mode.
    expect(fields).toHaveLength(Object.keys(DEFAULT_SETTINGS).length - 3);
    const enabled = fields.filter((f) => !f.querySelector('[aria-disabled="true"], :disabled'));
    expect(enabled).toEqual([]);
    await locked.unmount();
  });

  it("pauses capture and deletes the history after a confirmation", async () => {
    const { engine } = await startedEngine("week-of-play");
    const view = await privacy(engine);
    const c = view.container;
    expect(byText(c, "On this device")).toBeDefined();
    await click(c.querySelector("[role=switch]"));
    await settle();
    expect(engine.state.get().paused).toBe(true);
    await click(button(c, "Delete history"));
    expect(byText(c, "Delete QuickLayer history?")).toBeDefined();
    await click(button(c, "Delete"));
    await settle();
    expect(engine.state.get().sessions30).toBe(0);
    await view.unmount();
    await engine.dispose();
  });

  it("offers the history's file only with files, saves it and imports one", async () => {
    const { engine } = await startedEngine("week-of-play");
    const bare = await privacy(engine);
    expect(button(bare.container, "Export history")).toBeUndefined();
    await bare.unmount();
    const disk = folderDisk();
    const view = await privacy(engine, disk.files);
    const c = view.container;
    await click(button(c, "Export history"));
    await settle();
    await click(button(c, "Save"));
    await settle();
    expect(byText(c, "Saved as quicklayer-history-2026-10-15.json")).toBeDefined();
    await click(button(c, "Import history"));
    await settle();
    await click(rowNamed(c, "quicklayer-history-2026-10-15.json"));
    await settle();
    expect(byText(c, "Nothing new in this file")).toBeDefined();
    expect(disk.asked).toEqual([
      "save quicklayer-history-2026-10-15.json in /home/deck/Downloads",
      "open /home/deck/Downloads/quicklayer-history-2026-10-15.json",
    ]);
    await view.unmount();
    await engine.dispose();
  });

  it("asks before importing or deleting without a restore point", async () => {
    const { engine } = await startedEngine("week-of-play", undefined, {
      restorePoints: unwritable,
    });
    const disk = folderDisk({ "mine.json": engine.exportFile()?.text ?? "" });
    const view = await privacy(engine, disk.files);
    const c = view.container;
    await click(button(c, "Import history"));
    await settle();
    await click(rowNamed(c, "mine.json"));
    await settle();
    expect(byText(c, "Could not save a restore point, so nothing was changed")).toBeDefined();
    await click(button(c, "Continue without a restore point"));
    await settle();
    expect(byText(c, "Nothing new in this file")).toBeDefined();
    expect(button(c, "Continue without a restore point")).toBeUndefined();

    await click(button(c, "Delete history"));
    await click(button(c, "Delete"));
    await settle();
    expect(engine.state.get().sessions30).toBeGreaterThan(0);
    await click(button(c, "Continue without a restore point"));
    await settle();
    expect(engine.state.get().sessions30).toBe(0);
    expect(button(c, "Continue without a restore point")).toBeUndefined();
    await view.unmount();
    await engine.dispose();
  });

  it("says when another edition records play here, and nothing otherwise", async () => {
    const lease = createStore<{ readonly state: LeaseState | null }>({ state: null });
    const view = await mount(inProvider(<LeaseStatus lease={lease} t={t} />));
    const c = view.container;
    expect(c.textContent).toBe("");
    await act(async () => lease.set({ state: { held: false, holder: "hub" } }));
    expect(byText(c, "Recorded by another QuickLayer")).toBeDefined();
    await act(async () => lease.set({ state: { held: true } }));
    expect(c.textContent).toBe("");
    await view.unmount();
  });

  it("says nothing when the picker is closed", async () => {
    const { engine } = await startedEngine("first-run");
    const view = await privacy(engine, folderDisk().files);
    const c = view.container;
    await click(button(c, "Import history"));
    await settle();
    expect(byText(c, "Open a file")).toBeDefined();
    await click(button(c, "Cancel"));
    await settle();
    expect(byText(c, "Open a file")).toBeUndefined();
    expect(c.querySelector(".sh-status-line")).toBeNull();
    await view.unmount();
    await engine.dispose();
  });

  it("reloads the cards whenever asked and says so for a moment", async () => {
    vi.useFakeTimers();
    const reload = createCardsReload();
    const view = await mount(inProvider(<ReloadCards reload={reload} t={t} />));
    const c = view.container;
    expect(byText(c, "Cards drawn again")).toBeUndefined();
    await click(button(c, "Reload the cards"));
    await act(async () => vi.advanceTimersByTime(3000));
    await click(button(c, "Reload the cards"));
    expect(reload.state.get().count).toBe(2);
    await act(async () => vi.advanceTimersByTime(3000));
    expect(byText(c, "Cards drawn again")).toBeDefined();
    await act(async () => vi.advanceTimersByTime(1000));
    expect(byText(c, "Cards drawn again")).toBeUndefined();
    await view.unmount();
    vi.useRealTimers();
  });
});
