import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { at, session } from "../stats/plays";
import { changeField } from "./render";
import { type Page, sessionRows } from "./session-dialogs";
import { changingPage } from "./stats-page";

const NOON = at("2026-11-01T17:00:00Z");
const clockAt = (now: number) => vi.useFakeTimers({ toFake: ["Date"], now });

beforeEach(() => {
  vi.stubEnv("TZ", "America/New_York");
  clockAt(at("2026-11-02T03:30:00Z"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const START = 0;
const END = 1;

const moveField = (page: Page, field: number, arrow: "ArrowLeft" | "ArrowRight") =>
  changeField(page.all(".sh-modal .sh-stepped")[field], arrow);

const fields = (page: Page) =>
  page.all(".sh-modal input.sh-input__field").map((input) => (input as HTMLInputElement).value);

const kept = (page: Page) => page.engine.historyView()?.view.sessions ?? [];

const GAME = { name: "Game 1" };

describe("a session's hours on the day the clock goes back", () => {
  it("open as the row shows them and are saved as the fields do", async () => {
    const page = await changingPage([session(1, NOON + 3 * HOUR, 60, GAME)]);
    expect(sessionRows(page)[0]).toMatch(/^Game 13:00 PM – 4:00 PM/);
    await page.press(".sh-row__main", "3:00 PM");
    expect(fields(page)).toEqual(["3:00 PM", "4:00 PM", "1:00"]);
    await moveField(page, START, "ArrowLeft");
    expect(fields(page)[START]).toBe("2:55 PM");
    await page.press("button", "Save");
    expect(sessionRows(page)[0]).toMatch(/^Game 12:55 PM – 4:00 PM/);
    expect(kept(page)[0].start).toBe(NOON + 3 * HOUR - 5 * MINUTE);
    await page.unmount();
  });

  it("are the ones a session added by hand is given", async () => {
    const page = await changingPage([session(1, NOON, 30, GAME)]);
    await page.press(".sh-section button", "Add a session");
    expect(fields(page)).toEqual(["8:00 PM", "9:00 PM", "1:00"]);
    await page.press("button", "Add");
    expect(sessionRows(page).at(-1)).toMatch(/^Game 18:00 PM – 9:00 PM/);
    expect(kept(page).at(-1)?.start).toBe(NOON + 8 * HOUR);
    await page.unmount();
  });
});

describe("a session's own hours", () => {
  it("say which day it ends on, and an end not touched stays", async () => {
    clockAt(at("2026-12-23T21:40:00Z"));
    const start = at("2026-12-22T15:00:37.250Z");
    const long = session(1, start, 26 * 60, { ...GAME, activeMs: HOUR });
    const page = await changingPage([long]);
    await page.step("Period before");
    await page.press(".sh-row__main", "10:00 AM");
    expect(page.texts(".sh-modal .ql-fields")[0]).toContain("Wed, Dec 23");
    await moveField(page, START, "ArrowRight");
    expect(page.texts(".sh-modal .ql-fields")[0]).toContain("Wed, Dec 23");
    await page.press("button", "Save");
    const [{ end }] = kept(page);
    expect(end).toBe(start + DAY + 2 * HOUR);
    await page.unmount();
  });

  it("can be set on a part of a split session that started between two minutes", async () => {
    const page = await changingPage([session(1, NOON + 37_000, 60, GAME)]);
    const [{ id, start }] = kept(page);
    const cut = start + 30 * MINUTE;
    await act(() => page.engine.revise({ kind: "split", session: id, cut }));
    await page.press(".sh-row__main", "12:30 PM – 1:00 PM");
    await moveField(page, END, "ArrowRight");
    expect(page.all(".sh-modal .sh-banner")).toEqual([]);
    await page.press("button", "Save");
    expect(kept(page).map((s) => [s.start, s.end])).toEqual([
      [start, cut],
      [cut, NOON + 65 * MINUTE],
    ]);
    await page.unmount();
  });

  it("go whole to another day, seconds and all", async () => {
    const start = NOON + 10_000;
    const over = { ...GAME, end: start + 30 * MINUTE + 40_000, activeMs: 30 * MINUTE + 40_000 };
    const page = await changingPage([session(1, start, 30, over)]);
    await page.press(".sh-row__main", "12:00 PM");
    await page.press(".sh-modal .sh-row", "Day");
    await page.step("Previous month");
    await page.press("[role=gridcell]", "31");
    await page.press("button", "Save");
    // The clock had not gone back yet: noon came an hour earlier.
    expect(kept(page)[0]).toMatchObject({
      start: start - DAY - HOUR,
      end: over.end - DAY - HOUR,
      activeMs: over.activeMs,
    });
    await page.unmount();
  });
});
