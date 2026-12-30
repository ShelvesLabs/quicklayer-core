import { ShProvider, type ShSettingsPort, type ShSettingValue } from "@shelveslabs/ui";
import { act, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import {
  createStore,
  type Engine,
  type KeyValue,
  type LeaseState,
  memoryKeyValue,
} from "../../src/index";
import {
  CaptureStatus,
  createDisplay,
  DEFAULT_SETTINGS,
  LeaseStatus,
  displayOptions,
  type HistoryFiles,
  HistorySection,
  PanelContent,
  type PanelContentEngine,
  panelSections,
  ReloadCards,
  createCardsReload,
  retentionText,
  SETTINGS_DECLARATION,
  sizeText,
  StatsRow,
  viewsInEnglish,
} from "../../src/presentation/index";
import { flush } from "../helpers";
import { folderDisk, hostDisk, rowNamed } from "./disk";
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
  [...c.querySelectorAll<HTMLElement>(".sh-btn")].find(
    (b) => b.textContent === text || b.getAttribute("aria-label") === text,
  );

/** The header of the section with this title. */
const header = (c: HTMLElement, title: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-collapsible__title")]
    .find((el) => el.textContent?.startsWith(title))
    ?.closest<HTMLElement>("[aria-expanded]");

const openSection = (c: HTMLElement, title: string) => click(header(c, title));

/** Opens the menu of a declared choice and picks the option with this label. */
async function choose(c: HTMLElement, id: string, label: string) {
  await click(c.querySelector(`[data-sh-setting=${id}] [aria-haspopup=listbox]`));
  const options = [...document.querySelectorAll<HTMLElement>("[role=option]")];
  await click(options.find((option) => option.textContent === label));
}

/** The notices' own rows, drawn only while the notices are on, the hidden games' list, drawn as
 *  rows of its own, and the games counted only with input, chosen on each game's page. */
const NOT_DRAWN = [
  "hiddenGames",
  "idleLeftOut",
  "noticeDuration",
  "noticeDurationMinutes",
  "noticeBattery",
  "noticeBatteryLevel",
  "noticeSummary",
  "noticeSaveFailed",
];

/** Every declared field drawn now, by id. */
const marked = (c: HTMLElement) =>
  [...c.querySelectorAll("[data-sh-setting]")]
    .map((el) => el.getAttribute("data-sh-setting"))
    .sort();

/** The whole panel over the edition's settings in memory. */
async function wholePanel(engine: PanelContentEngine, refuse = "", writable = true) {
  const settings = memorySettings(refuse);
  const refused: string[] = [];
  const display = createDisplay({ declared: displayOptions(settings.values()) });
  const view = await mount(
    inProvider(
      <PanelContent
        engine={engine}
        display={display}
        settings={{
          declaration: SETTINGS_DECLARATION,
          port: settings.port,
          writable,
          onRefused: (id, reason) => refused.push(`${id} ${reason}`),
        }}
        sections={panelSections()}
        name="QuickLayer"
        locale="en-US"
        t={t}
      />,
    ),
  );
  return { view, settings, refused };
}

/** A place for restore points whose writes all fail, as a full disk. */
const unwritable: KeyValue = {
  get: async () => undefined,
  set: async () => {
    throw new Error("disk full");
  },
  remove: async () => undefined,
};

/** Whether the capture's switch is on, as it says to assistive technology. */
const captureSwitch = (c: HTMLElement) =>
  c.querySelector("[role=switch]")?.getAttribute("aria-checked");

/** The History section alone, open, without declared rules. */
async function history(engine: Engine, files?: HistoryFiles) {
  const sections = panelSections();
  sections.keep("history", true);
  return mount(
    inProvider(
      <HistorySection
        engine={engine}
        name="QuickLayer"
        sections={sections}
        files={files}
        locale="en-US"
        t={t}
      />,
    ),
  );
}

/** An engine over a copy of what `first` keeps: the same history on the same device. */
async function sameHistory(first: Awaited<ReturnType<typeof startedEngine>>) {
  // The backup waits for the history to be written.
  await first.engine.backupFile();
  const copy = memoryKeyValue(structuredClone(first.kv.dump()));
  return startedEngine("first-run", undefined, undefined, copy);
}

const sessionIds = (engine: Engine) => engine.historyView()?.view.sessions.map((s) => s.id);

/** A history that holds a session its own file, written after deleting it for good, says is
 *  gone: the file, the engine and the session's id. */
async function deletedElsewhere() {
  const { engine } = await startedEngine("week-of-play");
  const whole = engine.exportFile()?.text ?? "";
  const [first] = engine.historyView()?.view.sessions ?? [];
  const without = { withoutRestorePoint: true };
  await engine.removeForGood([first.id], without);
  const file = engine.exportFile()?.text ?? "";
  await engine.purge();
  await engine.importText(whole, without);
  return { engine, file, gone: first.id };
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

  it("draws each declared setting once, each only while it means something", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { view, settings } = await wholePanel(engine);
    const c = view.container;
    const titles = () =>
      [...c.querySelectorAll(".sh-collapsible__title")].map((el) => el.textContent);
    const all = Object.keys(DEFAULT_SETTINGS);
    const without = (...ids: string[]) =>
      all.filter((id) => !ids.includes(id) && !NOT_DRAWN.includes(id)).sort();
    const set = (id: string, value: ShSettingValue) => act(() => void settings.port.set(id, value));
    await openSection(c, "History");
    expect(marked(c)).toEqual(
      without("gridSize", "gridText", "listPicture", "gridPicture", "panelPicture"),
    );
    expect(titles()).toEqual(["Cards", "History"]);
    await choose(c, "cardMode", "Centered list");
    expect(settings.values().cardMode).toBe("list");
    expect(marked(c)).toEqual(
      without("gridSize", "gridText", "cardPicture", "gridPicture", "panelPicture"),
    );
    await choose(c, "cardMode", "Centered grid");
    expect(settings.values().cardMode).toBe("grid");
    expect(marked(c)).toEqual(without("cardPicture", "listPicture", "panelPicture"));
    await choose(c, "cardMode", "Panel beside the menu");
    expect(settings.values().cardMode).toBe("panel");
    const pictures = ["cardPicture", "listPicture", "gridPicture"];
    expect(marked(c)).toEqual(without("gridSize", "gridText", ...pictures));
    await set("showIcons", false);
    expect(marked(c)).toEqual(without("gridSize", "gridText", "panelPicture", ...pictures));
    await set("showCards", false);
    expect(marked(c)).toEqual([
      "mergeGapMinutes",
      "minSessionMinutes",
      "retentionDays",
      "showCards",
      "showNotices",
    ]);
    await view.unmount();
    await engine.dispose();
  });

  it("puts the layout first in Cards, in a menu, and the look last, on its row", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { view, settings } = await wholePanel(engine);
    const cards = header(view.container, "Cards")?.closest(".sh-collapsible");
    const fields = [...(cards?.querySelectorAll("[data-sh-setting]") ?? [])];
    expect(fields.at(0)?.getAttribute("data-sh-setting")).toBe("cardMode");
    expect(fields.at(0)?.querySelector("[aria-haspopup=listbox]")).not.toBeNull();
    expect(cards?.querySelector(".sh-collapsible__after")).toBeNull();
    expect(fields.at(-1)?.getAttribute("data-sh-setting")).toBe("appearance");
    const looks = [...(fields.at(-1)?.querySelectorAll<HTMLElement>("[role=radio]") ?? [])];
    expect(looks.map((look) => look.textContent)).toEqual(["Native", "Clean"]);
    await click(looks[1]);
    expect(settings.values().appearance).toBe("clean");
    expect(cards?.querySelectorAll("[role=radio]")).toHaveLength(2);
    await view.unmount();
    await engine.dispose();
  });

  it("shows the history's size beside how long it is kept", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { view } = await wholePanel(engine);
    await openSection(view.container, "History");
    const size = byText(view.container, "History size")?.closest(".sh-row");
    expect(size?.previousElementSibling?.getAttribute("data-sh-setting")).toBe("retentionDays");
    expect(size?.nextElementSibling?.getAttribute("data-sh-setting")).toBe("minSessionMinutes");
    expect(size?.textContent).toMatch(/^History size\d+ kB$/);
    await view.unmount();
    await engine.dispose();
  });

  it("draws the history's rows straight in its fold, with the privacy note last", async () => {
    const { engine } = await startedEngine("week-of-play");
    const { view } = await wholePanel(engine);
    await openSection(view.container, "History");
    const size = byText(view.container, "History size")?.closest(".sh-row");
    const fold = size?.parentElement;
    expect(fold?.classList.contains("sh-collapsible__content")).toBe(true);
    expect(fold?.lastElementChild?.textContent).toMatch(/^Everything stays on this device\./);
    await view.unmount();
    await engine.dispose();
  });

  it("writes a size in kilobytes, then megabytes with one decimal", () => {
    expect(sizeText(120, "en-US")).toBe("1 kB");
    expect(sizeText(312_400, "en-US")).toBe("312 kB");
    expect(sizeText(2_450_000, "pt-BR")).toBe("2,5 MB");
  });

  it("writes how long the history is kept in days, in whole years or as everything", () => {
    expect(retentionText(30, t)).toBe("30 d");
    expect(retentionText(365, t)).toBe("1 yr");
    expect(retentionText(36_500, t)).toBe("All");
  });

  it("reports a refused layout and draws every field disabled when not writable", async () => {
    const { engine } = await startedEngine("week-of-play");
    const open = await wholePanel(engine, "cardMode");
    await choose(open.view.container, "cardMode", "Centered list");
    expect(open.refused).toEqual(["cardMode locked"]);
    await open.view.unmount();
    const locked = await wholePanel(engine, "", false);
    await openSection(locked.view.container, "History");
    const fields = [...locked.view.container.querySelectorAll("[data-sh-setting]")];
    // The other layouts' own settings are left out in the stacked mode, the notices' while
    // they are off, and the hidden games are not a field.
    expect(fields).toHaveLength(Object.keys(DEFAULT_SETTINGS).length - 5 - NOT_DRAWN.length);
    const enabled = fields.filter((f) => !f.querySelector('[aria-disabled="true"], :disabled'));
    expect(enabled).toEqual([]);
    await locked.view.unmount();
    await engine.dispose();
  });

  it("turns the capture off and deletes the history after a confirmation", async () => {
    const { engine, kv } = await startedEngine("week-of-play");
    const view = await history(engine);
    const c = view.container;
    expect(byText(c, "On this device")).toBeDefined();
    expect(captureSwitch(c)).toBe("true");
    await click(c.querySelector("[role=switch]"));
    await settle();
    expect(engine.state.get().paused).toBe(true);
    expect(kv.dump().prefs).toEqual({ paused: true });
    expect(captureSwitch(c)).toBe("false");
    await click(button(c, "Delete history"));
    expect(byText(c, "Delete QuickLayer history?")).toBeDefined();
    expect(c.textContent).toContain(
      "is deleted, with the changes you made to them, the earlier time, the games' states and the notes.",
    );
    await click(button(c, "Delete"));
    await settle();
    expect(engine.state.get().sessions30).toBe(0);
    await view.unmount();
    await engine.dispose();
  });

  it("keeps the capture off for a history that had it off, without writing", async () => {
    const kv = memoryKeyValue();
    const before = await startedEngine("week-of-play", undefined, undefined, kv);
    await before.engine.setPaused(true);
    await before.engine.dispose();
    const kept = kv.dump();
    const written: string[] = [];
    const counted = {
      ...kv,
      set: async (key: string, value: unknown) => {
        written.push(key);
        await kv.set(key, value);
      },
    };
    const { engine } = await startedEngine("week-of-play", undefined, undefined, counted);
    const view = await history(engine);
    expect(captureSwitch(view.container)).toBe("false");
    expect(engine.state.get().capture).toBe("paused");
    expect(written).not.toContain("prefs");
    expect(kv.dump().prefs).toEqual(kept.prefs);
    await view.unmount();
    await engine.dispose();
  });

  it("offers the history's file only with files, saves it and imports one", async () => {
    const { engine } = await startedEngine("week-of-play");
    const bare = await history(engine);
    expect(button(bare.container, "Export history")).toBeUndefined();
    await bare.unmount();
    const disk = folderDisk();
    const view = await history(engine, disk.files);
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

  it("says the correction a file brings alone, instead of no sessions", async () => {
    const from = await startedEngine("week-of-play");
    const { engine } = await sameHistory(from);
    const played = from.engine.historyView()?.view.sessions.at(-1);
    if (!played) throw new Error("nothing played");
    const { id, activeMs } = played;
    await from.engine.revise({ kind: "times", session: id, activeMs: activeMs - 60_000 });
    const disk = folderDisk({ "theirs.json": from.engine.exportFile()?.text ?? "" });
    const view = await history(engine, disk.files);
    const c = view.container;
    await click(button(c, "Import history"));
    await settle();
    await click(rowNamed(c, "theirs.json"));
    await settle();
    expect(byText(c, "1 change to sessions")).toBeDefined();
    await view.unmount();
    await engine.dispose();
    await from.engine.dispose();
  });

  it("asks before importing a file that deletes sessions kept here, and Cancel keeps them", async () => {
    const { engine, file, gone } = await deletedElsewhere();
    const view = await history(engine, folderDisk({ "theirs.json": file }).files);
    const c = view.container;
    await click(button(c, "Import history"));
    await settle();
    await click(rowNamed(c, "theirs.json"));
    await settle();
    expect(byText(c, "This file deletes 1 session kept here")).toBeDefined();
    expect(button(c, "Import history")?.getAttribute("aria-disabled")).toBe("true");
    expect(sessionIds(engine)).toContain(gone);
    await click(button(c, "Cancel"));
    await settle();
    expect(byText(c, "This file deletes 1 session kept here")).toBeUndefined();
    expect(button(c, "Import")).toBeUndefined();
    expect(sessionIds(engine)).toContain(gone);
    await view.unmount();
    await engine.dispose();
  });

  it("imports that file once the user says so, and tells the sessions it deleted", async () => {
    const { engine, file, gone } = await deletedElsewhere();
    const view = await history(engine, folderDisk({ "theirs.json": file }).files);
    const c = view.container;
    await click(button(c, "Import history"));
    await settle();
    await click(rowNamed(c, "theirs.json"));
    await settle();
    await click(button(c, "Import"));
    await settle();
    expect(c.textContent).toContain("1 session deleted here, as the file asks");
    expect(button(c, "Import")).toBeUndefined();
    expect(sessionIds(engine)).not.toContain(gone);
    await view.unmount();
    await engine.dispose();
  });

  it("says the changes to sessions that an earlier version left without a session", async () => {
    const { engine } = await startedEngine("week-of-play");
    const lost =
      "2 changes you made to sessions no longer apply: an earlier version of QuickLayer folded them into daily totals";
    const plain = await history(engine);
    expect(byText(plain.container, lost)).toBeUndefined();
    await plain.unmount();
    const state = createStore({ ...engine.state.get(), orphanedRevisions: 2 });
    const view = await history({ ...engine, state });
    expect(byText(view.container, lost)).toBeDefined();
    await view.unmount();
    await engine.dispose();
  });

  it("saves the history and reads one back through the host's own picker", async () => {
    const { engine } = await startedEngine("week-of-play");
    const disk = hostDisk("quicklayer-history-2026-10-15.json");
    const view = await history(engine, disk.files);
    const c = view.container;
    await click(button(c, "Export history"));
    await settle();
    expect(byText(c, "Saved as quicklayer-history-2026-10-15.json")).toBeDefined();
    await click(button(c, "Import history"));
    await settle();
    expect(byText(c, "Nothing new in this file")).toBeDefined();
    expect(disk.asked).toEqual(["save quicklayer-history-2026-10-15.json", "open .json"]);
    expect(c.querySelector(".sh-file-picker")).toBeNull();
    await view.unmount();
    await engine.dispose();
  });

  it("puts saving and opening each file on one row, and the deletion last", async () => {
    const { engine } = await startedEngine("week-of-play");
    const view = await history(engine, folderDisk().files);
    const c = view.container;
    const rowOf = (label: string) => button(c, label)?.closest(".sh-row");
    expect(rowOf("Export history")).toBe(rowOf("Import history"));
    expect(rowOf("Export history")?.textContent).toContain("History file");
    expect(rowOf("Back up everything")).toBe(rowOf("Restore a backup"));
    expect(rowOf("Back up everything")?.textContent).toContain("Full backup");
    const buttons = [...c.querySelectorAll(".sh-btn")];
    expect(buttons.at(-1)?.textContent).toBe("Delete history");
    await view.unmount();
    await engine.dispose();
  });

  it("asks before importing or deleting without a restore point", async () => {
    const { engine } = await startedEngine("week-of-play", undefined, {
      restorePoints: unwritable,
    });
    const disk = folderDisk({ "mine.json": engine.exportFile()?.text ?? "" });
    const view = await history(engine, disk.files);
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
    const view = await history(engine, folderDisk().files);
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

  it("reloads the cards at each press, its icon before the text and no line after", async () => {
    const reload = createCardsReload();
    const view = await mount(inProvider(<ReloadCards reload={reload} t={t} />));
    const c = view.container;
    const reloadButton = button(c, "Reload the cards");
    expect(reloadButton?.firstElementChild?.tagName).toBe("svg");
    await click(reloadButton);
    await click(reloadButton);
    expect(reload.state.get().count).toBe(2);
    expect(c.querySelector(".sh-status")).toBeNull();
    await view.unmount();
  });
});
