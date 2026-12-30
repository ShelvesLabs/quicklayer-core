import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  action,
  isOff,
  NOW,
  notice,
  option,
  type Page,
  played,
  sessionRows,
} from "./session-dialogs";
import { changingPage } from "./stats-page";

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const SESSIONS = [
  played(3, "2026-12-20T10:00", 20),
  played(4, "2026-12-21T10:00", 20),
  played(1, "2026-12-23T10:00", 60),
  played(2, "2026-12-23T16:00", 30),
];

const games = (page: Page) =>
  page.all(".sh-modal [role=checkbox]").map((row) => ({
    text: row.textContent,
    ticked: row.getAttribute("aria-checked") === "true",
  }));

/** Types in the dialog's search field. */
async function find(page: Page, text: string) {
  const input = page.c.querySelector<HTMLInputElement>(".sh-modal input");
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    set?.call(input, text);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("moving a session to another game", () => {
  it("lists the other games, the ones played that day first, with nothing to move yet", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 0, "Move to another game");
    expect(page.texts(".sh-modal__title")).toEqual(["Move to another game"]);
    expect(page.texts(".sh-modal__desc")).toEqual(["Game 1 · Wed, Dec 23, 10:00 AM, 1 h 00 min"]);
    expect(games(page)).toEqual([
      { text: "Game 2Played that day", ticked: false },
      { text: "Game 4", ticked: false },
      { text: "Game 3", ticked: false },
    ]);
    expect(page.c.querySelector(".sh-search")?.contains(document.activeElement)).toBe(true);
    expect(page.all(".sh-modal .sh-banner")).toEqual([]);
    expect(isOff(action(page))).toBe(true);
    await page.unmount();
  });

  it("gives the session to the game ticked, and Undo gives it back", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 0, "Move to another game");
    await page.press(".sh-modal [role=checkbox]", "Game 2");
    expect(games(page)[0].ticked).toBe(true);
    await page.press("button", "Move");
    expect(page.all(".sh-modal")).toEqual([]);
    expect(sessionRows(page)[0]).toMatch(/^Game 210:00 AM – 11:00 AM/);
    expect(notice(page)).toEqual({
      title: "Session moved to Game 2",
      body: "Wed, Dec 23, 10:00 AM, 1 h 00 min",
      buttons: ["Undo"],
    });
    await page.press(".ql-change button", "Undo");
    expect(sessionRows(page)[0]).toMatch(/^Game 110:00 AM – 11:00 AM/);
    await page.unmount();
  });

  it("finds a game by its name, and says when none has it", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 0, "Move to another game");
    await find(page, "game 4");
    expect(games(page).map(({ text }) => text)).toEqual(["Game 4"]);
    await find(page, "nothing");
    expect(games(page)).toEqual([]);
    expect(page.c.textContent).toContain("No game with that name in the history.");
    await page.unmount();
  });

  it("gives it to another account where the history has more than one", async () => {
    const mine = { account: "c".repeat(32) };
    const page = await changingPage([
      played(1, "2026-12-23T10:00", 60, mine),
      played(2, "2026-12-23T16:00", 30, { account: "d".repeat(32) }),
    ]);
    await option(page, 0, "Move to another game");
    const account = page
      .all(".sh-modal .sh-row")
      .find((row) => row.textContent?.includes("Account"));
    expect(account?.textContent).toBe("AccountAnother account 1");
    await page.press(".sh-modal .sh-row", "Account");
    await page.press("[role=option]", "No account");
    expect(isOff(action(page))).toBe(false);
    await page.press("button", "Move");
    expect(notice(page).title).toBe("Session's account changed");
    const [moved] = page.engine.historyView()?.view.sessions ?? [];
    expect(moved.account).toBeUndefined();
    await page.unmount();
  });

  it("says why the history refuses a move, and keeps Move off", async () => {
    const page = await changingPage(SESSIONS);
    const preview = vi.spyOn(page.engine, "previewRevision");
    await option(page, 0, "Move to another game");
    preview.mockReturnValue({ ok: false, reason: "bad-game" });
    await page.press(".sh-modal [role=checkbox]", "Game 2");
    expect(page.texts(".sh-modal .sh-banner__title")).toEqual(["This is not a game"]);
    expect(isOff(action(page))).toBe(true);
    await page.unmount();
  });

  it("is written in Portuguese too", async () => {
    const page = await changingPage(SESSIONS);
    await page.language("pt-BR");
    await option(page, 0, "Passar para outro jogo");
    expect(page.texts(".sh-modal__title")).toEqual(["Passar para outro jogo"]);
    expect(games(page)[0].text).toBe("Game 2Jogado nesse dia");
    expect(action(page)?.textContent).toBe("Passar");
    await page.unmount();
  });
});
