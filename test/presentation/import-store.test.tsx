import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOUR } from "../../src/index";
import {
  ACCOUNT,
  back,
  checking,
  exported,
  FIRST,
  focused,
  held,
  importing,
  NOW,
  type Page,
  pick,
  played,
  pressIn,
  result,
  type Row,
  said,
  SECOND,
  step,
  store,
  tables,
} from "./import-kit";
import { until } from "./session-dialogs";

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const row = (game: number, day: string, minutes = 60, more: Partial<Row> = {}): Row => ({
  game,
  began: `2026-12-${day}T20:00:00`,
  minutes,
  ...more,
});

const FILE = [row(1, "10"), row(2, "11", 30), row(3_000_000_101, "12"), row(1, "13", 0)];
const KEPT = played(5, "2026-12-01T20:00", 60);
const stored = (page: Page) => held(page).map(({ appId }) => appId);
const next = (page: Page) => page.texts(".ql-import-next .sh-row__label");

const imported = async () => {
  const page = await checking([...FILE, row(1, "14", 90, { fix: true })], {
    before: { sessions: [KEPT] },
  });
  await store(page);
  return page;
};

describe("an import confirmed", () => {
  it("says what went in and what stayed out, and where to go next", async () => {
    const page = await imported();
    expect(result(page)).toEqual({
      title: "2 sessions added",
      body: "1 h 30 min in 2 games. 1 total of earlier time added. Stayed out: 1 for the reasons shown before and the play of 1 game not found.",
    });
    expect(stored(page)).toEqual([5, 1, 2]);
    expect(focused()).toBe("See your year");
    expect(next(page)).toEqual(["See your year", "Link the game not found", "Import another file"]);
    await back();
    expect(page.goBack).toHaveBeenCalledTimes(1);
    await page.unmount();
  });

  it("is taken back whole by one press, for want of nothing", async () => {
    const page = await imported();
    await page.press(".sh-banner .sh-btn", "Undo the import");
    await until(() => expect(result(page).title).toBe("Import undone"));
    expect(stored(page)).toEqual([5]);
    expect(page.engine.historyView()?.view.earlier ?? []).toEqual([]);
    expect(next(page)).toEqual(["Import another file"]);
    await page.unmount();
  });

  it("leads to the year on the page under it, and back from there leaves", async () => {
    const page = await imported();
    await page.press(".sh-row", "See your year");
    expect(page.texts(".sh-pill-tab[aria-selected=true]")).toEqual(["Year"]);
    expect(page.goBack).not.toHaveBeenCalled();
    await page.unmount();
  });

  it("is checked again for what stayed out, and brings only that", async () => {
    const page = await imported();
    await page.press(".sh-row", "Link the game not found");
    await step(page, "Check");
    await pressIn(page, "To look at", "1 game not found");
    await page.press(".sh-modal [aria-haspopup=listbox]", "Game 3000000101");
    await page.press("[role=option]", "Game 5");
    await page.press(".sh-modal .sh-btn", "Done");
    await until(() => expect(page.texts(".sh-metric__value")[0]).toBe("1"));
    await store(page);
    expect(stored(page)).toEqual([5, 1, 2, 5]);
    await page.unmount();
  });

  it("with only totals to bring says that they came", async () => {
    const page = await checking([row(1, "14", 90, { fix: true })]);
    await store(page, "Import");
    expect(result(page)).toEqual({
      title: "Import done",
      body: "1 total of earlier time added.",
    });
    await page.unmount();
  });

  it("offers no undo on an edition that keeps no restore points", async () => {
    const page = await checking(FILE, { before: { restorePoints: null } });
    await store(page);
    expect(page.texts(".sh-banner .sh-btn")).toEqual([]);
    await page.unmount();
  });
});

describe("presses the page had no time to answer", () => {
  /** Presses the buttons before anything is drawn again. */
  const together = (...buttons: readonly (HTMLElement | undefined)[]) =>
    act(async () => {
      for (const button of buttons) button?.click();
    });
  const button = (page: Page, name: string) =>
    page.all(".sh-btn").find((el) => el.textContent === name);

  it("store the import once, and the undo goes back to before it", async () => {
    const page = await checking(FILE, { before: { sessions: [KEPT] } });
    const importPlan = vi.spyOn(page.engine, "importPlan");
    const add = button(page, "Add 2 sessions");
    await together(add, add);
    await step(page, "Done");
    expect(importPlan).toHaveBeenCalledTimes(1);
    expect(result(page).title).toBe("2 sessions added");
    const useRestorePoint = vi.spyOn(page.engine, "useRestorePoint");
    const undo = button(page, "Undo the import");
    await together(undo, undo);
    await until(() => expect(result(page).title).toBe("Import undone"));
    expect(useRestorePoint).toHaveBeenCalledTimes(1);
    expect(stored(page)).toEqual([5]);
    await page.unmount();
  });

  it("let nothing cancel what is already being stored", async () => {
    const page = await checking(FILE);
    await together(button(page, "Add 2 sessions"), button(page, "Cancel"));
    await step(page, "Done");
    expect(stored(page)).toEqual([1, 2]);
    await page.unmount();
  });
});

describe("an import that is not stored", () => {
  const refusing = async (reason: string) => {
    const page = await checking(FILE);
    vi.spyOn(page.engine, "importPlan").mockResolvedValueOnce(reason as never);
    await page.press(".sh-btn", "Add 2 sessions");
    return page;
  };

  it("asks before going on without a restore point, and Cancel stores nothing", async () => {
    const page = await refusing("no-restore-point");
    await until(() => expect(page.texts(".sh-confirm__title")).toHaveLength(1));
    expect(page.texts(".sh-confirm__title")).toEqual(["A restore point could not be saved"]);
    expect(focused()).toBe("Cancel");
    await page.press(".sh-confirm .sh-btn", "Cancel");
    expect(stored(page)).toEqual([]);
    await page.press(".sh-btn", "Add 2 sessions");
    await step(page, "Done");
    await page.unmount();
  });

  it("goes on without one when the user says so", async () => {
    const page = await refusing("no-restore-point");
    await until(() => expect(page.texts(".sh-confirm__title")).toHaveLength(1));
    await page.press(".sh-confirm .sh-btn", "Import anyway");
    await step(page, "Done");
    expect(stored(page)).toEqual([1, 2]);
    await page.unmount();
  });

  it.each([
    ["read-only", "The history is read-only here."],
    [
      "unreadable",
      "The history could not be saved. It is as it was, or already has all of the file.",
    ],
  ])("says why over the preview, which stays: %s", async (reason, body) => {
    const page = await refusing(reason);
    expect(await said(page)).toEqual({ title: "Nothing was added", body });
    expect(focused()).toContain("Nothing was added");
    await store(page);
    await page.unmount();
  });

  it("says the same of a history that fails as it writes", async () => {
    const page = await checking(FILE);
    vi.spyOn(page.engine, "importPlan").mockRejectedValueOnce(new Error("full"));
    await page.press(".sh-btn", "Add 2 sessions");
    expect((await said(page)).body).toMatch(/^The history could not be saved/);
    await page.unmount();
  });

  it("says that the time zone could not be kept", async () => {
    const page = await importing({ programs: { "a.db": tables([row(1, "10")]) } });
    vi.spyOn(page.playFiles, "keepTimeZone").mockResolvedValue(false);
    await pick(page, SECOND, "a.db");
    await step(page, "Check");
    await page.press(".sh-btn", "Add 1 session");
    expect((await said(page)).body).toMatch(/^The time zone of its times could not be saved/);
    expect(stored(page)).toEqual([]);
    await page.unmount();
  });

  it("goes back to the files when the history is not open, or fails as it is read", async () => {
    const page = await importing({ programs: { "a.json": exported(FILE) } });
    const view = vi.spyOn(page.engine, "previewPlan").mockReturnValueOnce(null);
    await pick(page, FIRST, "a.json");
    expect((await said(page)).body).toBe("The history is not open yet. Try again in a moment.");
    view.mockImplementationOnce(() => {
      throw new Error("no");
    });
    await pick(page, FIRST, "a.json");
    await until(() =>
      expect(page.texts(".ql-import-said .sh-banner__body")).toEqual([
        "It could not be read now. Try again.",
      ]),
    );
    await page.unmount();
  });
});

describe("a history that changed since the preview", () => {
  it("shows the preview as it is now, and stores nothing until confirmed again", async () => {
    const page = await checking(FILE);
    const start = Date.parse("2026-12-10T20:00:00Z");
    const same = { appId: 1, account: ACCOUNT, start, end: start + HOUR, activeMs: HOUR };
    const none = { days: [], totals: [], leftOut: [] };
    await page.engine.importPlan({ origin: "elsewhere", sessions: [same], ...none });
    await page.press(".sh-btn", "Add 2 sessions");
    expect((await said(page)).title).toBe("The history changed since this preview");
    expect(stored(page)).toEqual([1]);
    await page.press(".sh-btn", "Add 1 session");
    await step(page, "Done");
    expect(stored(page)).toEqual([1, 2]);
    await page.unmount();
  });
});

describe("leaving in the middle", () => {
  it("while it is stored leaves the page, and the history gets the whole of it", async () => {
    const page = await checking([...FILE, row(1, "14", 90, { fix: true })]);
    const importPlan = page.engine.importPlan.bind(page.engine);
    let go = () => {};
    vi.spyOn(page.engine, "importPlan").mockImplementation(async (...asked) => {
      await new Promise<void>((done) => (go = done));
      return importPlan(...asked);
    });
    await page.press(".sh-btn", "Add 2 sessions");
    await until(() => expect(page.texts(".sh-btn").join()).toContain("Adding…"));
    const cancel = page.all(".sh-btn").find((button) => button.textContent === "Cancel");
    expect(cancel?.getAttribute("aria-disabled")).toBe("true");
    await page.press("[role=switch]", "Game 1");
    expect(page.texts(".sh-btn").join()).toContain("Adding…");
    await back();
    expect(page.goBack).toHaveBeenCalledTimes(1);
    await page.unmount();
    await act(async () => go());
    await until(() => expect(stored(page)).toEqual([1, 2]));
  });
});

describe("an undo that does not go through", () => {
  const undoing = async (outcome: string) => {
    const page = await imported();
    const use = vi.spyOn(page.engine, "useRestorePoint").mockResolvedValueOnce(outcome as never);
    await page.press(".sh-banner .sh-btn", "Undo the import");
    return { page, use };
  };

  it("says that the point could not be read, and can be tried again", async () => {
    const { page } = await undoing("unreadable");
    expect(await said(page)).toEqual({
      title: "The import was not undone",
      body: "Its restore point could not be read. Nothing was changed.",
    });
    await page.press(".sh-banner .sh-btn", "Undo the import");
    await until(() => expect(result(page).title).toBe("Import undone"));
    await page.unmount();
  });

  it("asks before going on with no point of the history as it is", async () => {
    const { page, use } = await undoing("no-restore-point");
    await until(() => expect(page.texts(".sh-confirm__title")).toHaveLength(1));
    await page.press(".sh-confirm .sh-btn", "Undo anyway");
    await until(() => expect(result(page).title).toBe("Import undone"));
    expect(use.mock.calls.map(([, options]) => options)).toEqual([
      { withoutRestorePoint: false },
      { withoutRestorePoint: true },
    ]);
    await page.unmount();
  });

  it("says that the history could not be saved", async () => {
    const page = await imported();
    vi.spyOn(page.engine, "useRestorePoint").mockRejectedValueOnce(new Error("full"));
    await page.press(".sh-banner .sh-btn", "Undo the import");
    expect((await said(page)).body).toMatch(/^The history could not be saved/);
    await page.unmount();
  });
});

describe("the import's page", () => {
  it("is written in the user's language", async () => {
    const page = await imported();
    await page.language("pt-BR");
    expect(page.texts(".sh-page__title")).toEqual(["Importar histórico"]);
    expect(result(page).title).toBe("2 sessões adicionadas");
    await page.unmount();
  });
});
