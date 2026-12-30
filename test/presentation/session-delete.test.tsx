import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modalStack } from "./modal-stack";
import {
  action,
  isOff,
  NOW,
  notice,
  option,
  type Page,
  played,
  sessionRows,
  until,
} from "./session-dialogs";
import { changingPage } from "./stats-page";

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const SESSIONS = [played(1, "2026-12-23T10:00", 60), played(2, "2026-12-23T16:00", 30)];

const question = (page: Page) => ({
  title: page.texts(".sh-modal__title")[0],
  body: page.texts(".sh-modal__desc")[0],
});

const forGood = (page: Page) => page.press(".sh-modal [role=switch]", "Delete for good");

/** Makes the engine answer as one that could not save a restore point. */
function withoutRoom(page: Page) {
  const remove = page.engine.removeForGood.bind(page.engine);
  return vi
    .spyOn(page.engine, "removeForGood")
    .mockImplementation(async (ids, options) =>
      options?.withoutRestorePoint ? remove(ids, options) : false,
    );
}

describe("deleting a session", () => {
  it("asks first, with the focus on the button that keeps it", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 0, "Delete");
    expect(question(page)).toEqual({
      title: "Delete this session?",
      body: "Game 1, Wed, Dec 23, 10:00 AM, 1 h 00 min. It leaves every total. You can undo this in “Changes you made” while the detail is kept, 30 days.",
    });
    expect(document.activeElement?.textContent).toBe("Keep it");
    await page.press("button", "Keep it");
    expect(page.all(".sh-modal")).toEqual([]);
    expect(sessionRows(page)).toHaveLength(2);
    expect(page.all(".ql-change")).toEqual([]);
    await page.unmount();
  });

  it("leaves it out of the list and the totals, and Undo brings it back", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 0, "Delete");
    await page.press("button", "Delete");
    expect(sessionRows(page)).toHaveLength(1);
    expect(page.c.textContent).not.toContain("10:00 AM – 11:00 AM");
    expect(notice(page)).toEqual({
      title: "Session deleted",
      body: "Wed, Dec 23, 10:00 AM, 1 h 00 min. The totals already count without it.",
      buttons: ["Undo"],
    });
    expect(document.activeElement?.textContent).toBe("Undo");
    await page.press(".ql-change button", "Undo");
    expect(sessionRows(page)).toHaveLength(2);
    expect(notice(page)).toEqual({
      title: "Change undone",
      body: "Wed, Dec 23, 10:00 AM, 1 h 00 min",
      buttons: [],
    });
    await page.unmount();
  });

  it("deletes for good with the switch on, and then offers no undo", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 0, "Delete");
    await forGood(page);
    expect(question(page).body).toBe(
      "Game 1, Wed, Dec 23, 10:00 AM, 1 h 00 min. It leaves every total and the history. Only a restore point brings it back: one taken before this still holds the session, until you remove that point in the panel's History section. Traces of it may stay on this device for a few hours, longer while a game is left open.",
    );
    await page.press("button", "Delete");
    await until(() => expect(sessionRows(page)).toHaveLength(1));
    expect(notice(page)).toEqual({
      title: "Session deleted for good",
      body: "Wed, Dec 23, 10:00 AM, 1 h 00 min",
      buttons: [],
    });
    const view = page.engine.historyView()?.view;
    expect(view?.sessions.map(({ appId }) => appId)).toEqual([2]);
    expect(view?.revised?.excluded ?? []).toEqual([]);
    await page.unmount();
  });

  it("asks again when no restore point could be saved, and deletes only on a second yes", async () => {
    const page = await changingPage(SESSIONS);
    const asked = withoutRoom(page);
    await option(page, 0, "Delete");
    await forGood(page);
    await page.press("button", "Delete");
    expect(question(page)).toEqual({
      title: "A restore point could not be saved",
      body: "Game 1, Wed, Dec 23, 10:00 AM, 1 h 00 min. Without a restore point, nothing brings it back. Delete it for good anyway?",
    });
    expect(document.activeElement?.textContent).toBe("Keep it");
    await page.press("button", "Keep it");
    expect(sessionRows(page)).toHaveLength(2);
    expect(page.all(".ql-change")).toEqual([]);
    expect(asked).toHaveBeenCalledTimes(1);
    await option(page, 0, "Delete");
    await forGood(page);
    await page.press("button", "Delete");
    await page.press("button", "Delete anyway");
    await until(() => expect(sessionRows(page)).toHaveLength(1));
    expect(notice(page).title).toBe("Session deleted for good");
    expect(asked).toHaveBeenLastCalledWith([SESSIONS[0].id], { withoutRestorePoint: true });
    await page.unmount();
  });

  it("says that a part of a split session cannot go for good alone", async () => {
    const page = await changingPage(SESSIONS);
    const cut = SESSIONS[0].start + (SESSIONS[0].end - SESSIONS[0].start) / 2;
    await act(() => page.engine.revise({ kind: "split", session: SESSIONS[0].id, cut }));
    expect(sessionRows(page)).toHaveLength(3);
    await option(page, 0, "Delete");
    await forGood(page);
    await page.press("button", "Delete");
    await until(() => expect(page.all(".ql-change")).toHaveLength(1));
    expect(sessionRows(page)).toHaveLength(3);
    expect(notice(page)).toEqual({
      title: "The session was not deleted",
      body: "It is a part of a session that was split, and a part can't go for good alone. Undo the split first, or delete it without “Delete for good”.",
      buttons: [],
    });
    await page.unmount();
  });

  it("does not say that the session stayed when its deletion could not be saved", async () => {
    const page = await changingPage(SESSIONS);
    vi.spyOn(page.engine, "removeForGood").mockResolvedValue(false);
    await option(page, 0, "Delete");
    await forGood(page);
    await page.press("button", "Delete");
    await page.press("button", "Delete anyway");
    await until(() => expect(page.all(".ql-change")).toHaveLength(1));
    expect(notice(page)).toEqual({
      title: "The deletion could not be saved",
      body: "The session may still be here, or be gone the next time the history opens. Close and look at the list again.",
      buttons: [],
    });
    await page.unmount();
  });

  it("says why nothing can be deleted while the history is only read", async () => {
    const page = await changingPage(SESSIONS);
    vi.spyOn(page.engine, "previewRevision").mockReturnValue({ ok: false, reason: "read-only" });
    await option(page, 0, "Delete");
    expect(page.texts(".sh-modal .sh-banner__title")).toEqual([
      "The history can't be changed right now",
    ]);
    expect(isOff(action(page))).toBe(true);
    await page.press("button", "Delete");
    expect(page.texts(".sh-modal__title")).toEqual(["Delete this session?"]);
    await page.unmount();
  });

  it("is drawn by the library inside the frame of a client's modal stack", async () => {
    const stack = modalStack();
    const page = await changingPage(SESSIONS, { ui: stack.ui });
    await option(page, 0, "Delete");
    expect(page.all(".sh-modal")).toEqual([]);
    const shown = await stack.show();
    const root = shown.container.querySelector(".frame > .sh-root");
    expect(root?.querySelector(".sh-modal__title")?.textContent).toBe("Delete this session?");
    await until(() => expect(document.activeElement?.textContent).toBe("Keep it"));
    await shown.unmount();
    await page.unmount();
  });

  it("asks in Portuguese too", async () => {
    const page = await changingPage(SESSIONS);
    await page.language("pt-BR");
    await option(page, 0, "Excluir");
    expect(question(page).title).toBe("Excluir esta sessão?");
    expect(page.texts(".sh-modal__actions button")).toEqual(["Manter", "Excluir"]);
    expect(page.texts(".sh-modal [role=switch]")[0]).toContain("Apagar de vez");
    await page.unmount();
  });
});
