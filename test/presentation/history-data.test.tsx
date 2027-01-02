import { type HostUiPort, ShProvider } from "@shelveslabs/ui";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { createStore, type Engine, type EngineState, type PlayFilesPort } from "../../src/index";
import { HistoryData, type HistoryDataProps } from "../../src/presentation/history-data";
import {
  HistorySection,
  type HistorySectionProps,
  createPanelReturn,
  HistoryWarnings,
  type PanelReturn,
  panelSections,
  viewsInEnglish,
} from "../../src/presentation/index";
import { flush } from "../helpers";
import { manualTime } from "../../src/testing/time";
import { startedEngine } from "./kit";
import { byText, click, mount } from "./render";
import { pageOver } from "./stats-page";

const t = viewsInEnglish;
const settle = () => act(flush);

const buttonIn = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-btn")].find((b) => b.textContent === text);
const rowIn = (c: HTMLElement, label: string) => byText(c, label)?.closest<HTMLElement>(".sh-row");
const titles = (c: HTMLElement) =>
  [...c.querySelectorAll(".sh-info-card__title")].map((title) => title.textContent);

const noFiles = () => {
  const refuse = vi.fn(async () => ({ ok: false, reason: "x", message: "x" }) as const);
  return { saveText: refuse, openText: refuse };
};

/** A device with nothing of another program's. */
const PROGRAMS: PlayFilesPort = {
  find: async () => [],
  readKept: async () => ({ ok: false, reason: "missing" }),
  readChosen: async () => ({ ok: false, reason: "missing" }),
  stop: () => undefined,
  account: async () => null,
  timeZone: async () => null,
  keepTimeZone: async () => false,
};

async function data(more: Partial<HistoryDataProps> = {}) {
  const { engine } = await startedEngine("week-of-play");
  const view = await mount(
    <ShProvider pluginId="page" surface="page">
      <HistoryData engine={engine} name="QuickLayer" locale="en-US" t={t} {...more} />
    </ShProvider>,
  );
  const close = async () => {
    await view.unmount();
    await engine.dispose();
  };
  return { c: view.container, close };
}

describe("the deletion", () => {
  it.each([
    [[], "Only a restore point brings them back."],
    [null, "This cannot be undone."],
  ])("says what brings the sessions back, with points %j", async (points, text) => {
    const { engine } = await startedEngine("week-of-play");
    const kept = { ...engine, restorePoints: async () => points };
    const view = await data({ engine: kept });
    await settle();
    const row = rowIn(view.c, "Delete history");
    expect(row?.textContent).toContain(text);
    await click(row?.querySelector(".sh-btn"));
    expect(view.c.textContent).toContain(`the notes. ${text}`);
    await view.close();
    await engine.dispose();
  });
});

describe("the history's data", () => {
  it("offers only what the edition has, the deletion always last", async () => {
    const bare = await data();
    expect(titles(bare.c)).toEqual([]);
    expect([...bare.c.querySelectorAll(".sh-row__label")].map((el) => el.textContent)).toEqual([
      "Delete history",
    ]);
    await bare.close();
    const opened: string[] = [];
    const whole = await data({
      files: noFiles(),
      openChanges: () => void opened.push("changes"),
      openShortSessions: () => void opened.push("short"),
    });
    expect(titles(whole.c)).toEqual(["Full backup", "The history alone", "Fix"]);
    expect([...whole.c.querySelectorAll(".sh-row__label")].at(-1)?.textContent).toBe(
      "Delete history",
    );
    await click(rowIn(whole.c, "Changes you made"));
    await click(rowIn(whole.c, "Clean up short sessions"));
    expect(opened).toEqual(["changes", "short"]);
    await whole.close();
    const one = await data({ openShortSessions: () => undefined });
    expect(rowIn(one.c, "Clean up short sessions")).toBeDefined();
    expect(byText(one.c, "Changes you made")).toBeUndefined();
    await one.close();
  });

  it("imports through the page of imports where there is one, which says it reads other programs", async () => {
    const files = noFiles();
    const own = await data({ files });
    expect(byText(own.c, "The sessions in a .json file")).toBeDefined();
    await click(buttonIn(own.c, "Import history"));
    expect(files.openText).toHaveBeenCalledTimes(1);
    await own.close();
    const openImport = vi.fn();
    const view = await data({ files, openImport });
    expect(
      byText(view.c, "The sessions in a .json file, or another program's play history"),
    ).toBeDefined();
    await click(buttonIn(view.c, "Import history"));
    expect(files.openText).toHaveBeenCalledTimes(1);
    expect(openImport).toHaveBeenCalledTimes(1);
    await view.close();
  });

  it("imports other programs' history where there is no file to save", async () => {
    const openImport = vi.fn();
    const view = await data({ openImport });
    expect(view.c.textContent).toContain("or another program's play history");
    expect(buttonIn(view.c, "Export history")).toBeUndefined();
    await click(buttonIn(view.c, "Import history"));
    expect(openImport).toHaveBeenCalledTimes(1);
    await view.close();
  });
});

describe("the page of the history's data", () => {
  const open = async (props = {}) => {
    const { engine } = await startedEngine("week-of-play");
    const page = await pageOver(engine, { screen: "data", ...props });
    await settle();
    const close = async () => {
      await page.unmount();
      await engine.dispose();
    };
    return { ...page, close };
  };

  it("says where the history is and its size, and B leaves it", async () => {
    const page = await open();
    expect(page.texts(".sh-page__title")).toEqual(["Manage data"]);
    expect(page.period()).toMatch(/^On this device · \d+ kB$/);
    await page.cancel();
    expect(page.goBack).toHaveBeenCalledTimes(1);
    await page.close();
  });

  it("opens its pages over it, and B comes back to the row each was opened from", async () => {
    const page = await open({ files: noFiles() });
    for (const label of ["Changes you made", "Clean up short sessions"]) {
      const row = rowIn(page.c, label);
      row?.focus();
      await click(row);
      expect(page.texts(".sh-page__title")).toEqual([label]);
      await page.cancel();
      expect(page.goBack).not.toHaveBeenCalled();
      expect(page.texts(".sh-page__title")).toEqual(["Manage data"]);
      expect(document.activeElement).toBe(rowIn(page.c, label));
    }
    await page.close();
  });

  it("imports on the spot, or on the page of imports where it reads other programs", async () => {
    const files = noFiles();
    const plain = await open({ files });
    await plain.press(".sh-btn", "Import history");
    expect(files.openText).toHaveBeenCalledTimes(1);
    await plain.close();
    const page = await open({ files, playFiles: PROGRAMS });
    await page.press(".sh-btn", "Import history");
    expect(page.texts(".sh-page__title")).toEqual(["Import history"]);
    await page.cancel();
    expect(page.texts(".sh-page__title")).toEqual(["Manage data"]);
    await page.close();
  });
});

describe("the way to the history's data", () => {
  const section = async (more: Partial<HistorySectionProps> = {}, ui?: HostUiPort) => {
    const { engine } = await startedEngine("week-of-play");
    const sections = panelSections();
    sections.keep("history", true);
    const view = await mount(
      <ShProvider pluginId="panel" surface="qam" ui={ui}>
        <HistorySection
          engine={engine}
          name="QuickLayer"
          sections={sections}
          locale="en-US"
          t={t}
          {...more}
        />
      </ShProvider>,
    );
    const close = async () => {
      await view.unmount();
      await engine.dispose();
    };
    return { c: view.container, close };
  };

  it("is one row after the capture's switch, which says what the page does and the size", async () => {
    const openData = vi.fn();
    const view = await section({ openData, files: noFiles() });
    const labels = [...view.c.querySelectorAll(".sh-row__label")].map((el) => el.textContent);
    expect(labels).toEqual(["Capture", "Manage data"]);
    const row = rowIn(view.c, "Manage data");
    expect(row?.textContent).toMatch(/Back up, import, fix and delete · \d+ kB/);
    await click(row);
    expect(openData).toHaveBeenCalledTimes(1);
    await view.close();
    const bare = await section({ openData });
    expect(rowIn(bare.c, "Manage data")?.textContent).toContain(
      "Restore points, fixes and deletion",
    );
    await bare.close();
  });

  it("folds the data into the section where there is no page to open", async () => {
    const view = await section({ files: noFiles() });
    expect(buttonIn(view.c, "Back up everything")).toBeUndefined();
    await click(byText(view.c, "Manage data")?.closest("[aria-expanded]"));
    expect(titles(view.c)).toEqual(["Full backup", "The history alone"]);
    expect(rowIn(view.c, "Delete history")).toBeDefined();
    await view.close();
  });

  it("takes the focus back to that row, once for each return", async () => {
    const back: PanelReturn = createStore({ row: null });
    const moved: (Element | null)[] = [];
    const ui = {
      focus: {
        moveTo: (stop: Element) => {
          moved.push(stop);
          return true;
        },
      },
    } as unknown as HostUiPort;
    const view = await section({ openData: () => undefined, back }, ui);
    const row = rowIn(view.c, "Manage data");
    row?.focus();
    expect(moved).toEqual([]);
    await act(async () => back.set({ row: "data" }));
    expect(moved).toEqual([row]);
    await click(row);
    expect(back.get().row).toBeNull();
    await act(async () => back.set({ row: "data" }));
    expect(back.get().drawn).toBe(true);
    expect(moved).toEqual([row, row]);
    await view.close();
    expect(back.get().row).toBeNull();
  });
});

describe("the return to the panel", () => {
  it("gives the client its own moment once the row is drawn, however late", () => {
    const time = manualTime();
    const { state, ask, end } = createPanelReturn(time.scheduler);
    const drawnAfter = (ms: number) => {
      ask();
      time.advance(ms);
      state.set({ row: "data", drawn: true });
    };
    drawnAfter(2_900);
    time.advance(1_400);
    expect(state.get().row).toBe("data");
    time.advance(100);
    expect(state.get().row).toBeNull();
    drawnAfter(0);
    time.advance(1_500);
    expect(state.get().row).toBeNull();
    drawnAfter(2_900);
    end();
    time.advance(5_000);
    expect(state.get().row).toBeNull();
  });

  it("is asked for only as long as the panel takes to draw", () => {
    const time = manualTime();
    const { state, ask, end } = createPanelReturn(time.scheduler);
    ask();
    expect(state.get().row).toBe("data");
    time.advance(2_000);
    ask();
    time.advance(2_000);
    expect(state.get().row).toBe("data");
    time.advance(1_000);
    expect(state.get().row).toBeNull();
    ask();
    end();
    expect(state.get().row).toBeNull();
  });

  it("ends with the panel out of sight, and hears no more", () => {
    const { state, ask } = createPanelReturn(manualTime().scheduler);
    const remove = vi.fn();
    let leave = () => undefined as void;
    ask((end) => {
      leave = end;
      return remove;
    });
    expect([state.get().row, remove.mock.calls.length]).toEqual(["data", 0]);
    leave();
    expect([state.get().row, remove.mock.calls.length]).toEqual([null, 1]);
  });
});

describe("what is wrong with the history", () => {
  const warned = async (state: Partial<EngineState>) => {
    const { engine } = await startedEngine("first-run");
    const shown: Pick<Engine, "state"> = {
      state: createStore({ ...engine.state.get(), ...state }),
    };
    const view = await mount(
      <ShProvider pluginId="panel" surface="qam">
        <HistoryWarnings engine={shown} name="QuickLayer" t={t} />
      </ShProvider>,
    );
    const lines = [...view.container.querySelectorAll(".sh-status")].map((el) => el.textContent);
    await view.unmount();
    await engine.dispose();
    return lines;
  };

  it("is told over the sections, and nothing is while all is well", async () => {
    expect(await warned({})).toEqual([]);
    expect(await warned({ storage: "memory", ready: false })).toEqual([]);
    expect(await warned({ storage: "memory" })).toEqual([
      "The history lasts only until a restart: there is no storage",
    ]);
    expect(await warned({ storeStatus: "read-only", orphanedRevisions: 2 })).toEqual([
      "The history is read-only: a newer version of QuickLayer saved it",
      "2 changes you made to sessions no longer apply: an earlier version of QuickLayer folded them into daily totals",
    ]);
  });
});
