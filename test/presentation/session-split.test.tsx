import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { key } from "./render";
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
  played(1, "2026-12-23T10:00", 60, { activeMs: 50 * 60_000 }),
  played(2, "2026-12-23T16:00", 1),
];

const slider = (page: Page) => page.c.querySelector(".sh-modal [role=slider]");
const metrics = (page: Page) => page.texts(".sh-modal .sh-metric");

describe("splitting a session", () => {
  it("opens with the cut in the middle and each part's share of the time", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 0, "Split in two");
    expect(page.texts(".sh-modal__title")).toEqual(["Split in two"]);
    expect(page.texts(".sh-modal__desc")).toEqual(["Game 1 · Wed, Dec 23, 10:00 AM to 11:00 AM"]);
    expect(slider(page)?.getAttribute("aria-valuetext")).toBe("10:30 AM");
    expect(page.c.querySelector(".sh-modal")?.contains(document.activeElement)).toBe(true);
    expect(metrics(page)).toEqual([
      "First25 min10:00 AM – 10:30 AM",
      "Second25 min10:30 AM – 11:00 AM",
    ]);
    expect(page.c.textContent).toContain("The two add up to the 50 min played.");
    await page.unmount();
  });

  it("follows the cut as it moves", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 0, "Split in two");
    for (let n = 0; n < 6; n++) await key(slider(page), "ArrowRight");
    expect(slider(page)?.getAttribute("aria-valuetext")).toBe("10:36 AM");
    expect(metrics(page)).toEqual([
      "First30 min10:00 AM – 10:36 AM",
      "Second20 min10:36 AM – 11:00 AM",
    ]);
    await page.unmount();
  });

  it("makes two sessions of the one, and Undo makes them one again", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 0, "Split in two");
    await page.press("button", "Split");
    expect(page.all(".sh-modal")).toEqual([]);
    expect(sessionRows(page).slice(0, 2)).toEqual([
      expect.stringMatching(/^Game 110:00 AM – 10:30 AM/),
      expect.stringMatching(/^Game 110:30 AM – 11:00 AM/),
    ]);
    expect(notice(page)).toEqual({
      title: "Session split in two",
      body: "Wed, Dec 23, 10:00 AM, 50 min",
      buttons: ["Undo"],
    });
    await page.press(".ql-change button", "Undo");
    expect(sessionRows(page)[0]).toMatch(/^Game 110:00 AM – 11:00 AM/);
    expect(sessionRows(page)).toHaveLength(2);
    await page.unmount();
  });

  it("says why a session too short has no two parts, and keeps Split off", async () => {
    const page = await changingPage(SESSIONS);
    await option(page, 1, "Split in two");
    expect(page.texts(".sh-modal .sh-banner__title")).toEqual(["These times don't fit"]);
    expect(isOff(action(page))).toBe(true);
    await page.press("button", "Split");
    expect(page.texts(".sh-modal__title")).toEqual(["Split in two"]);
    await page.unmount();
  });

  it("is written in Portuguese too", async () => {
    const page = await changingPage(SESSIONS);
    await page.language("pt-BR");
    await option(page, 0, "Dividir em duas");
    expect(page.texts(".sh-modal__title")).toEqual(["Dividir em duas"]);
    expect(slider(page)?.textContent).toContain("Dividir às");
    expect(page.texts(".sh-modal .sh-metric__label")).toEqual(["Primeira", "Segunda"]);
    await page.unmount();
  });
});
