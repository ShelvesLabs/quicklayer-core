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
  until,
} from "./session-dialogs";
import { changingPage } from "./stats-page";

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const SESSIONS = [
  played(1, "2026-12-22T22:30", 30),
  played(1, "2026-12-23T10:00", 60),
  played(1, "2026-12-23T14:00", 45),
  played(2, "2026-12-23T16:00", 30),
];

const ticks = (page: Page) =>
  page.all(".sh-modal [role=checkbox]").map((row) => ({
    text: row.textContent,
    ticked: row.getAttribute("aria-checked") === "true",
  }));

const result = (page: Page) =>
  page.texts(".sh-modal .sh-row").find((row) => row?.startsWith("Result"));

describe("joining sessions", () => {
  it("offers the game's sessions within a day, the nearest one ticked, and says what joining gives", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 0, "Join with another");
    expect(page.texts(".sh-modal__title")).toEqual(["Join with another"]);
    expect(page.texts(".sh-modal__desc")).toEqual(["Game 1 · Wed, Dec 23, 10:00 AM, 1 h 00 min"]);
    expect(ticks(page)).toEqual([
      { text: "Wed, Dec 23, 2:00 PM45 min · starts 3 h 00 min after", ticked: true },
      { text: "Tue, Dec 22, 10:30 PM30 min · ends 11 h 00 min before", ticked: false },
    ]);
    expect(page.c.querySelector(".sh-modal")?.contains(document.activeElement)).toBe(true);
    expect(result(page)).toBe(
      "Result10:00 AM to 2:45 PM. The 3 h 00 min between them does not count as play.1 h 45 min",
    );
    expect(page.c.textContent).toContain(
      "Only sessions of the same game, account and device can be joined.",
    );
    await page.unmount();
  });

  it("makes one session of the ones ticked, and Undo gives them back", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 0, "Join with another");
    await page.press("button", "Join");
    await until(() => expect(page.all(".sh-modal")).toEqual([]));
    expect(sessionRows(page)).toHaveLength(2);
    expect(sessionRows(page)[0]).toMatch(/^Game 110:00 AM – 2:45 PM/);
    expect(notice(page)).toEqual({
      title: "Sessions joined",
      body: "Wed, Dec 23, 10:00 AM, 1 h 45 min",
      buttons: ["Undo"],
    });
    await page.press(".ql-change button", "Undo");
    expect(sessionRows(page)).toHaveLength(3);
    await page.unmount();
  });

  it("has nothing to join with no session ticked", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 0, "Join with another");
    await page.press(".sh-modal [role=checkbox]", "2:00 PM");
    expect(result(page)).toBeUndefined();
    expect(isOff(action(page))).toBe(true);
    await page.press("button", "Join");
    expect(page.texts(".sh-modal__title")).toEqual(["Join with another"]);
    await page.unmount();
  });

  it("says so when the game has no other session near", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 2, "Join with another");
    expect(ticks(page)).toEqual([]);
    expect(page.texts(".sh-modal .sh-banner__title")).toEqual(["No other session to join"]);
    expect(isOff(action(page))).toBe(true);
    await page.unmount();
  });

  it("says why the history refuses a join, and keeps Join off", async () => {
    const page = await changingPage(SESSIONS);
    vi.spyOn(page.engine, "previewRevision").mockReturnValue({ ok: false, reason: "unlike" });
    await option(page, 0, "Join with another");
    expect(page.texts(".sh-modal .sh-banner__title")).toEqual(["These can't be joined"]);
    expect(isOff(action(page))).toBe(true);
    await page.unmount();
  });

  it("is written in Portuguese too", async () => {
    const page = await changingPage(SESSIONS);
    await page.language("pt-BR");
    await option(page, 0, "Unir com outra");
    expect(page.texts(".sh-modal__title")).toEqual(["Unir com outra"]);
    expect(ticks(page)[1].text).toContain("termina 11 h 00 min antes");
    expect(result(page)).toContain("O tempo entre elas, 3 h 00 min, não conta como jogo.");
    await page.unmount();
  });

  it.each([
    ["en-US", "Join with another", "Dec 23, 2:00 PM", "Dec 22, 10:30 PM"],
    ["pt-BR", "Unir com outra", "23 de dez., 14:00", "22 de dez., 22:30"],
  ])("says the days of the hours when they run over two, in %s", async (tag, join, off, on) => {
    const page = await changingPage(SESSIONS);
    await page.language(tag);
    await option(page, 0, join);
    await page.press(".sh-modal [role=checkbox]", off);
    await page.press(".sh-modal [role=checkbox]", on);
    const text = {
      "en-US": "ResultTue, Dec 22, 10:30 PM to Wed, Dec 23, 11:00 AM.",
      "pt-BR": "Resultadode ter., 22 de dez., 22:30 a qua., 23 de dez., 11:00.",
    }[tag];
    expect(result(page)).toContain(text);
    await page.unmount();
  });
});
