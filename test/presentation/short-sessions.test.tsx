import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flush } from "../helpers";
import { at, session } from "../stats/plays";
import { click, key } from "./render";
import { modalStack } from "./modal-stack";
import { until } from "./session-dialogs";
import { changingPage } from "./stats-page";

const NOW = at("2026-12-23T21:40:00Z");

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const played = (appId: number, start: string, minutes: number) =>
  session(appId, at(`${start}:00Z`), minutes, { name: `Game ${appId}` });

const SESSIONS = [
  played(2, "2026-11-28T10:00", 4),
  played(1, "2026-12-02T20:01", 8),
  played(3, "2026-12-10T22:58", 6),
  played(6, "2026-12-12T19:44", 7),
  played(2, "2026-12-15T10:00", 10),
  played(1, "2026-12-21T21:10", 94),
  played(5, "2026-12-22T08:10", 9),
];

type Page = Awaited<ReturnType<typeof changingPage>>;

const short = (props = {}) => changingPage(SESSIONS, { screen: "short-sessions", ...props });

const found = (page: Page) =>
  page.all("[role=checkbox]").map((row) => ({
    session: row.querySelector(".sh-row__label")?.textContent,
    when: row.querySelector(".sh-row__desc")?.textContent,
    marked: row.getAttribute("aria-checked") === "true",
  }));

const names = (page: Page) => found(page).map((row) => row.session);
const counted = (page: Page) => page.texts(".sh-section__control");
const button = (page: Page) => page.all(".sh-btn[data-sh-variant=danger]").at(-1) as HTMLElement;
const kept = (page: Page) => page.engine.historyView()?.view.sessions.length;

/** What the page last said: its notice, or its question. */
const said = (page: Page) => page.c.querySelector(".ql-change, .sh-modal")?.textContent ?? null;

/** Waits for the page to say something else, while what was asked of it is written. */
async function answered(page: Page, before: string | null) {
  for (let turn = 0; turn < 100 && said(page) === before; turn++) await act(flush);
}

/** Presses the button, says yes and lets the restore point and the change be written. */
async function remove(page: Page) {
  await click(button(page));
  await page.press(".sh-modal .sh-btn", "Delete");
  await answered(page, null);
}

async function pick(page: Page, row: string, option: string) {
  await page.press("[aria-haspopup=listbox]", row);
  await page.press("[role=option]", option);
}

describe("the short sessions to clean up", () => {
  it("are this month's under ten minutes at first, every one marked", async () => {
    const page = await short();
    expect(page.texts(".sh-page__title")).toEqual(["Clean up short sessions"]);
    expect(found(page)).toEqual([
      { session: "Game 5 · 9 min", when: "Tue, Dec 22, 8:10 AM", marked: true },
      { session: "Game 6 · 7 min", when: "Sat, Dec 12, 7:44 PM", marked: true },
      { session: "Game 3 · 6 min", when: "Thu, Dec 10, 10:58 PM", marked: true },
      { session: "Game 1 · 8 min", when: "Wed, Dec 2, 8:01 PM", marked: true },
    ]);
    expect(counted(page)).toEqual(["4 of 4 marked · 30 min"]);
    expect(button(page).textContent).toBe("Delete 4 sessions");
    expect(page.texts(".sh-section__note")).toEqual([
      "A restore point is saved first, and one “Undo” brings them all back.",
    ]);
    await page.unmount();
  });

  it("are found by how short they are, by the month and by the game", async () => {
    const page = await short();
    await key(page.c.querySelector("[role=slider]"), "ArrowLeft");
    expect(names(page)).toEqual(["Game 6 · 7 min", "Game 3 · 6 min", "Game 1 · 8 min"]);
    await pick(page, "Period", "November 2026");
    expect(names(page)).toEqual(["Game 2 · 4 min"]);
    await pick(page, "Period", "All the detail kept");
    expect(names(page)).toHaveLength(4);
    await pick(page, "Games", "Game 1");
    expect(names(page)).toEqual(["Game 1 · 8 min"]);
    await pick(page, "Games", "Game 5");
    expect(names(page)).toEqual([]);
    expect(page.texts(".sh-empty__title")).toEqual(["No session this short"]);
    expect(button(page).getAttribute("aria-disabled")).toBe("true");
    await page.unmount();
  });

  it("under one minute are the ones that read so", async () => {
    const under = { end: at("2026-12-20T10:00:40Z"), activeMs: 40_000 };
    const quick = { ...played(4, "2026-12-20T10:00", 1), ...under };
    const page = await changingPage([...SESSIONS, quick, played(6, "2026-12-21T10:00", 1)], {
      screen: "short-sessions",
    });
    for (let n = 0; n < 9; n++) await key(page.c.querySelector("[role=slider]"), "ArrowLeft");
    expect(page.texts(".sh-section")[0]).toContain("1 min");
    expect(names(page)).toEqual(["Game 4 · under a minute"]);
    await page.unmount();
  });

  it("lose and take back their mark, and the count follows", async () => {
    const page = await short();
    await page.press("[role=checkbox]", "Game 1");
    expect(found(page).map((row) => row.marked)).toEqual([true, true, true, false]);
    expect(counted(page)).toEqual(["3 of 4 marked · 22 min"]);
    expect(button(page).textContent).toBe("Delete 3 sessions");
    await page.press("[role=checkbox]", "Game 1");
    expect(counted(page)).toEqual(["4 of 4 marked · 30 min"]);
    await page.unmount();
  });

  it("go together at the button, only the marked ones, and one undo brings them all back", async () => {
    const page = await short();
    await page.press("[role=checkbox]", "Game 1");
    expect(kept(page)).toBe(SESSIONS.length);
    expect(await page.engine.restorePoints()).toEqual([]);
    await remove(page);
    expect(kept(page)).toBe(SESSIONS.length - 3);
    expect(await page.engine.restorePoints()).toHaveLength(1);
    expect(page.texts(".ql-change .sh-banner__title")).toEqual(["3 short sessions deleted"]);
    expect(page.texts(".ql-change .sh-banner__body")).toEqual(["Under 10 min, December 2026"]);
    expect(page.c.querySelector(".ql-change")?.contains(document.activeElement)).toBe(true);
    expect(names(page)).toEqual(["Game 1 · 8 min"]);
    const deleted = said(page);
    await page.press(".ql-change .sh-btn", "Undo");
    await answered(page, deleted);
    expect(kept(page)).toBe(SESSIONS.length);
    expect(page.texts(".ql-change .sh-banner__title")).toEqual(["Change undone"]);
    expect(counted(page)).toEqual(["3 of 4 marked · 22 min"]);
    await page.unmount();
  });

  it("are written in the user's language", async () => {
    const page = await short();
    await page.language("pt-BR");
    expect(page.texts(".sh-page__title")).toEqual(["Limpar sessões curtas"]);
    expect(counted(page)).toEqual(["4 de 4 marcadas · 30 min"]);
    expect(button(page).textContent).toBe("Excluir 4 sessões");
    await page.unmount();
  });
});

describe("a clean-up with no restore point", () => {
  const unsaved = async () => {
    const page = await short();
    const revise = vi
      .spyOn(page.engine, "revise")
      .mockResolvedValueOnce({ ok: false, reason: "no-restore-point" });
    await remove(page);
    return { page, revise };
  };

  it("says so and deletes nothing until the user says to go on", async () => {
    const { page } = await unsaved();
    expect(page.texts(".sh-modal__title")).toEqual(["A restore point could not be saved"]);
    expect(page.texts(".sh-modal__desc")).toEqual([
      "Delete them anyway? “Undo” still brings them back.",
    ]);
    await page.press(".sh-modal .sh-btn", "Keep them");
    expect(page.all(".sh-modal")).toEqual([]);
    expect(kept(page)).toBe(SESSIONS.length);
    expect(counted(page)).toEqual(["4 of 4 marked · 30 min"]);
    await page.unmount();
  });

  it("goes on without one once the user confirms", async () => {
    const { page, revise } = await unsaved();
    await page.press(".sh-modal .sh-btn", "Delete anyway");
    await answered(page, null);
    expect(revise.mock.calls.map(([, options]) => options)).toEqual([
      { withoutRestorePoint: false },
      { withoutRestorePoint: true },
    ]);
    expect(kept(page)).toBe(SESSIONS.length - 4);
    expect(page.texts(".ql-change .sh-banner__title")).toEqual(["4 short sessions deleted"]);
    await page.unmount();
  });
});

describe("the question before a clean-up", () => {
  const focused = () => document.activeElement?.textContent;

  it("opens on the button that deletes nothing, and nothing goes before a yes", async () => {
    const page = await short();
    const revise = vi.spyOn(page.engine, "revise");
    for (const leave of [
      () => page.press(".sh-modal .sh-btn", "Keep them"),
      () => key(document.activeElement, "Escape"),
    ]) {
      await act(async () => button(page).focus());
      await click(button(page));
      expect(page.texts(".sh-modal__title")).toEqual(["Delete 4 short sessions?"]);
      expect(page.texts(".sh-modal__desc")).toEqual([
        "A restore point is saved first, and one “Undo” brings them all back.",
      ]);
      expect(focused()).toBe("Keep them");
      await leave();
      expect(page.all(".sh-modal")).toEqual([]);
      expect(focused()).toBe("Delete 4 sessions");
    }
    expect(revise).not.toHaveBeenCalled();
    expect(page.goBack).not.toHaveBeenCalled();
    await page.unmount();
  });

  it("goes on the client's modal stack, and is asked of one session in Portuguese too", async () => {
    const stack = modalStack();
    const page = await short({ ui: stack.ui });
    await page.language("pt-BR");
    for (const game of ["Game 1", "Game 3", "Game 5"]) await page.press("[role=checkbox]", game);
    await click(button(page));
    expect(page.all(".sh-modal")).toEqual([]);
    const shown = await stack.show();
    expect(shown.container.querySelector(".sh-modal__title")?.textContent).toBe(
      "Excluir 1 sessão curta?",
    );
    await until(() => expect(focused()).toBe("Manter"));
    await shown.unmount();
    expect(kept(page)).toBe(SESSIONS.length);
    await page.unmount();
  });
});

describe("the question of a clean-up with no restore point", () => {
  const refuse = (page: Page) =>
    vi
      .spyOn(page.engine, "revise")
      .mockResolvedValueOnce({ ok: false, reason: "no-restore-point" });
  const focused = () => document.activeElement?.textContent;

  it("opens on the button that deletes nothing, and gives the focus back", async () => {
    const page = await short();
    refuse(page);
    for (const leave of [
      () => page.press(".sh-modal .sh-btn", "Keep them"),
      () => key(document.activeElement, "Escape"),
    ]) {
      await act(async () => button(page).focus());
      await remove(page);
      expect(focused()).toBe("Keep them");
      await leave();
      expect(page.all(".sh-modal")).toEqual([]);
      expect(focused()).toBe("Delete 4 sessions");
      expect(page.goBack).not.toHaveBeenCalled();
      refuse(page);
    }
    expect(kept(page)).toBe(SESSIONS.length);
    await page.unmount();
  });

  it("goes on the client's modal stack, on the same button", async () => {
    const stack = modalStack();
    const page = await short({ ui: stack.ui });
    refuse(page);
    await click(button(page));
    const first = await stack.show();
    await click([...first.container.querySelectorAll("button")].at(-1));
    await first.unmount();
    await until(() => expect(stack.count()).toBe(2));
    expect(page.all(".sh-modal")).toEqual([]);
    const shown = await stack.show();
    await until(() => expect(focused()).toBe("Keep them"));
    await click([...shown.container.querySelectorAll("button")].at(-1));
    await shown.unmount();
    await answered(page, null);
    expect(kept(page)).toBe(SESSIONS.length - 4);
    await page.unmount();
  });
});

describe("the page of short sessions", () => {
  it("opens when asked to, the focus on its first row, and back from it leaves the page", async () => {
    const page = await short();
    expect(document.activeElement?.textContent).toContain("Shorter than");
    await page.cancel();
    expect(page.goBack).toHaveBeenCalledTimes(1);
    await page.unmount();
  });
});
