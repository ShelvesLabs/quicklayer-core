import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeField } from "./render";
import {
  action,
  isOff,
  NOW,
  notice,
  option,
  type Page,
  played,
  until,
  writeNote,
} from "./session-dialogs";
import { changingPage } from "./stats-page";

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const SESSIONS = [played(1, "2026-12-23T10:00", 60), played(1, "2026-12-23T16:00", 30)];

const TITLE = "The change could not be saved";

/** The engine's next change of the kind told fails to be written. */
const fails = (page: Page, change: "revise" | "removeForGood" | "setNote" | "setGameState") =>
  vi.spyOn(page.engine, change).mockRejectedValueOnce(new Error("storage gone"));

const said = (page: Page) => page.texts(".sh-modal .sh-banner__title");

describe("a change that could not be saved", () => {
  it("is told in the dialog that edits, which can save it again", async () => {
    const page = await changingPage(SESSIONS);
    fails(page, "revise");
    await page.press(".sh-row__main", "10:00 AM");
    await changeField(page.all(".sh-modal .sh-stepped")[0], "ArrowLeft");
    await page.press("button", "Save");
    await until(() => expect(said(page)).toEqual([TITLE]));
    expect(isOff(action(page))).toBe(false);
    await page.press("button", "Save");
    await until(() => expect(notice(page).title).toBe("Session corrected"));
    await page.unmount();
  });

  it("is told in the dialog that splits, which can do it again", async () => {
    const page = await changingPage(SESSIONS);
    fails(page, "revise");
    await option(page, 0, "Split in two");
    await act(async () => action(page)?.click());
    await until(() => expect(said(page)).toEqual([TITLE]));
    await act(async () => action(page)?.click());
    await until(() => expect(notice(page).title).toBe("Session split in two"));
    await page.unmount();
  });

  it("is told over the sessions for one deleted, and for an undo", async () => {
    const page = await changingPage(SESSIONS);
    fails(page, "revise");
    await option(page, 0, "Delete");
    await page.press("button", "Delete");
    await until(() => expect(notice(page).title).toBe(TITLE));
    await option(page, 0, "Delete");
    await page.press("button", "Delete");
    await until(() => expect(notice(page).title).toBe("Session deleted"));
    fails(page, "revise");
    await page.press(".ql-change button", "Undo");
    await until(() => expect(notice(page).title).toBe(TITLE));
    await page.unmount();
  });

  it("is told for one deleted for good", async () => {
    const page = await changingPage(SESSIONS);
    fails(page, "removeForGood");
    await option(page, 0, "Delete");
    await page.press(".sh-modal [role=switch]", "Delete for good");
    await page.press("button", "Delete");
    await until(() => expect(notice(page).title).toBe("The deletion could not be saved"));
    expect(page.all(".sh-modal")).toEqual([]);
    await page.unmount();
  });

  it("is told for a state, in Portuguese too", async () => {
    const page = await changingPage(SESSIONS, { game: 1 });
    await page.language("pt-BR");
    fails(page, "setGameState");
    await page.choose("Estado", "Jogando");
    await until(() => expect(notice(page).title).toBe("O estado não foi salvo"));
    expect(notice(page).body).toBe(
      "Não deu para gravar. Tente de novo; ele pode aparecer quando o histórico abrir de novo.",
    );
    await page.unmount();
  });

  it("is told in the dialog of a note, which keeps the text", async () => {
    const page = await changingPage(SESSIONS);
    fails(page, "setNote");
    await option(page, 0, "Note");
    await writeNote(page, "at the boss");
    await page.press("button", "Save");
    await until(() => expect(said(page)).toEqual(["The note was not saved"]));
    expect(page.c.querySelector("textarea")?.value).toBe("at the boss");
    await page.press("button", "Save");
    await until(() => expect(page.all(".sh-modal")).toEqual([]));
    expect(page.texts(".sh-note[data-sh-inline]")).toEqual(["at the boss"]);
    await page.unmount();
  });
});
