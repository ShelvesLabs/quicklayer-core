import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MINUTE } from "../../src/shared/time";
import { at, session } from "../stats/plays";
import { key } from "./render";
import { changingPage } from "./stats-page";

const NOW = at("2026-12-23T21:40:00Z");

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const played = (appId: number, start: string, minutes: number, over = {}) =>
  session(appId, at(`${start}:00Z`), minutes, { name: `Game ${appId}`, ...over });

const SESSIONS = [
  played(1, "2026-12-23T10:00", 60),
  played(1, "2026-12-23T14:00", 45),
  played(2, "2026-12-23T16:00", 30),
];

type Page = Awaited<ReturnType<typeof changingPage>>;

const START = 0;
const END = 1;
const PLAYED = 2;

/** Left or right on one of the dialog's three fields, as many times as told. */
async function step(page: Page, field: number, arrow: "ArrowLeft" | "ArrowRight", times = 1) {
  for (let n = 0; n < times; n++) await key(page.all(".sh-modal .sh-stepped")[field], arrow);
}

const fields = (page: Page) =>
  page.all(".sh-modal input.sh-input__field").map((input) => (input as HTMLInputElement).value);

const sessionRows = (page: Page) =>
  page.texts(".sh-section .sh-row").filter((row) => row?.includes(" – "));

const openFirst = async (page: Page) => {
  await page.press(".sh-row__main", "10:00 AM");
  expect(page.texts(".sh-modal__title")).toEqual(["Edit session"]);
};

describe("editing a session", () => {
  it("opens on the session's day and hours, beside what was observed, with nothing to save", async () => {
    const page = await changingPage(SESSIONS);
    await openFirst(page);
    expect(page.texts(".sh-modal__desc")).toEqual([
      "Game 1 · observed 10:00 AM to 11:00 AM, 1 h 00 min",
    ]);
    expect(page.c.querySelector(".sh-modal .sh-row")?.textContent).toContain("Day");
    expect(fields(page)).toEqual(["10:00 AM", "11:00 AM", "1:00"]);
    expect(page.all(".sh-modal .sh-banner")).toEqual([]);
    expect(page.all(".sh-modal__actions button")[1].getAttribute("aria-disabled")).toBe("true");
    expect(page.c.textContent).toContain(
      "What was observed is kept as long as the session's detail is.",
    );
    await page.unmount();
  });

  it("takes the focus on its first field as it opens, and gives it back to the row on B", async () => {
    const page = await changingPage(SESSIONS);
    const row = page.all(".sh-row__main").find((el) => el.textContent?.includes("10:00 AM"));
    await act(async () => row?.focus());
    const from = document.activeElement;
    await openFirst(page);
    expect(page.c.querySelector(".sh-modal")?.contains(document.activeElement)).toBe(true);
    await page.cancel();
    expect(page.all(".sh-modal")).toEqual([]);
    expect(document.activeElement?.textContent).toBe(from?.textContent);
    await page.unmount();
  });

  it("saves new hours and time, shows them in the list and offers to undo", async () => {
    const page = await changingPage(SESSIONS);
    await openFirst(page);
    await step(page, START, "ArrowRight", 2);
    await step(page, PLAYED, "ArrowLeft", 3);
    expect(fields(page)).toEqual(["10:10 AM", "11:00 AM", "0:45"]);
    await page.press("button", "Save");
    expect(page.all(".sh-modal")).toEqual([]);
    expect(sessionRows(page)[0]).toMatch(
      /^Game 110:10 AM – 11:00 AM · Corrected \(observed 1 h 00 min\)/,
    );
    expect(page.texts(".ql-change .sh-banner__title")).toEqual(["Session corrected"]);
    expect(page.texts(".ql-change .sh-banner__body")).toEqual(["Wed, Dec 23, 10:10 AM, 45 min"]);
    expect(document.activeElement?.textContent).toBe("Undo");
    await page.press(".ql-change button", "Undo");
    expect(sessionRows(page)[0]).toMatch(/^Game 110:00 AM – 11:00 AM · Observed/);
    expect(page.texts(".ql-change .sh-banner__title")).toEqual(["Change undone"]);
    expect(page.all(".ql-change button")).toEqual([]);
    await page.unmount();
  });

  it("says why the hours are refused and keeps Save off, until they fit", async () => {
    const page = await changingPage(SESSIONS);
    await openFirst(page);
    await step(page, END, "ArrowRight", 40);
    expect(fields(page)[END]).toBe("2:20 PM");
    expect(page.texts(".sh-modal .sh-banner__title")).toEqual(["This time is taken"]);
    expect(page.texts(".sh-modal .sh-banner__body")).toEqual([
      "Game 1 already has a session from 2:00 PM to 2:45 PM on this day. Change the times, or join the two.",
    ]);
    const save = page.all(".sh-modal__actions button")[1];
    expect(save.getAttribute("aria-disabled")).toBe("true");
    await page.press("button", "Save");
    expect(page.texts(".sh-modal__title")).toEqual(["Edit session"]);
    await step(page, END, "ArrowLeft", 8);
    expect(page.all(".sh-modal .sh-banner")).toEqual([]);
    expect(save.getAttribute("aria-disabled")).not.toBe("true");
    await page.unmount();
  });

  it("refuses a time played longer than the new hours are apart, in both languages", async () => {
    const page = await changingPage(SESSIONS);
    await openFirst(page);
    await step(page, END, "ArrowLeft", 4);
    expect(page.texts(".sh-modal .sh-banner__title")).toEqual(["These times don't fit"]);
    await page.unmount();
    const other = await changingPage(SESSIONS);
    await other.language("pt-BR");
    await other.press(".sh-row__main", "10:00");
    expect(other.texts(".sh-modal__title")).toEqual(["Corrigir sessão"]);
    await step(other, END, "ArrowLeft", 4);
    expect(other.texts(".sh-modal .sh-banner__title")).toEqual(["Estes horários não fecham"]);
    expect(other.texts(".sh-modal .sh-banner__body")).toEqual([
      "O fim tem de vir depois do início, e o tempo jogado tem de caber entre os dois.",
    ]);
    await other.unmount();
  });

  it("only warns when another game ran in the new hours, and saves all the same", async () => {
    const page = await changingPage(SESSIONS);
    await page.press(".sh-row__main", "2:00 PM");
    await step(page, END, "ArrowRight", 18);
    await step(page, PLAYED, "ArrowRight", 3);
    expect(fields(page)).toEqual(["2:00 PM", "4:15 PM", "1:00"]);
    expect(page.texts(".sh-modal .sh-banner__title")).toEqual(["Game 2 was running then"]);
    await page.press("button", "Save");
    expect(page.all(".sh-modal")).toEqual([]);
    expect(sessionRows(page)[1]).toMatch(
      /^Game 12:00 PM – 4:15 PM · Corrected \(observed 45 min\)/,
    );
    const [changed] =
      page.engine.historyView()?.view.sessions.filter(({ corrected }) => corrected) ?? [];
    expect(changed.activeMs).toBe(60 * MINUTE);
    await page.unmount();
  });

  it("moves a session to another day", async () => {
    const page = await changingPage(SESSIONS);
    await openFirst(page);
    await page.press(".sh-modal .sh-row", "Day");
    await page.press(".sh-date__day,[role=gridcell]", "21");
    await page.press("button", "Save");
    expect(page.texts(".ql-change .sh-banner__body")).toEqual([
      "Mon, Dec 21, 10:00 AM, 1 h 00 min",
    ]);
    expect(page.c.textContent).not.toContain("10:00 AM – 11:00 AM");
    await page.unmount();
  });
});
