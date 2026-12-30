import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { at, session } from "../stats/plays";
import { option, until } from "./session-dialogs";
import { changingPage, statsPage } from "./stats-page";

const NOW = at("2026-12-23T21:40:00Z");
const TIMERS = ["Date", "setTimeout", "clearTimeout"] as const;

beforeEach(() => void vi.useFakeTimers({ toFake: [...TIMERS], now: NOW }));
afterEach(() => void vi.useRealTimers());

const SESSIONS = [session(1, at("2026-12-23T19:00:00Z"), 40, { name: "Game 1" })];
const later = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
const focused = () => document.activeElement?.textContent;

describe("the focus as the page opens", () => {
  it("is on the page's first row", async () => {
    const page = await statsPage({ sessions: SESSIONS });
    expect(focused()).toContain("Now playing");
    await page.unmount();
  });

  it("is on the game's state, its first stop, when the page opens on a game", async () => {
    const page = await statsPage({ sessions: SESSIONS }, { game: 1 });
    expect(focused()).toContain("State");
    await page.unmount();
  });

  it("is asked of a client that was still drawing until it takes it", async () => {
    const moveTo = vi.fn<(stop: Element) => boolean>(() => false);
    const page = await statsPage({ sessions: SESSIONS }, { ui: { focus: { moveTo } } });
    expect(moveTo).toHaveBeenCalledTimes(1);
    expect(focused()).toContain("Now playing");
    await later(100);
    moveTo.mockReturnValue(true);
    await later(100);
    expect(moveTo.mock.calls.map(([stop]) => stop.textContent)).toEqual(Array(3).fill(focused()));
    await later(1000);
    expect(moveTo).toHaveBeenCalledTimes(3);
    await page.unmount();
  });

  it("stays where the user moved it meanwhile", async () => {
    const moveTo = vi.fn(() => false);
    const page = await statsPage({ sessions: SESSIONS }, { ui: { focus: { moveTo } } });
    await act(async () => page.all(".sh-pill-tab")[1].focus());
    await later(1000);
    expect(moveTo).toHaveBeenCalledTimes(1);
    expect(focused()).toBe("Week");
    await page.unmount();
  });

  it("stops asking a client that never takes it, and when the page closes", async () => {
    const moveTo = vi.fn(() => false);
    const page = await statsPage({ sessions: SESSIONS }, { ui: { focus: { moveTo } } });
    await later(60_000);
    expect(moveTo).toHaveBeenCalledTimes(31);
    const closing = await statsPage({ sessions: SESSIONS }, { ui: { focus: { moveTo } } });
    await closing.unmount();
    await later(60_000);
    expect(moveTo).toHaveBeenCalledTimes(32);
    await page.unmount();
  });
});

describe("the focus back from a game", () => {
  const LINE = ".sh-bar-list__item";
  const both = [...SESSIONS, session(2, at("2026-12-23T16:00:00Z"), 30, { name: "Game 2" })];

  it("is on the line it was opened from, though a notice left the page meanwhile", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const page = await changingPage(both);
    await option(page, 0, "Delete");
    await page.press("button", "Delete");
    await page.press(".ql-change button", "Undo");
    await until(() => expect(page.all(LINE)).toHaveLength(2));
    const line = page.all(LINE)[0];
    await act(async () => line.focus());
    const opened = focused();
    await act(async () => line.click());
    expect(page.all(".ql-change")).toEqual([]);
    await page.cancel();
    expect(focused()).toBe(opened);
    await page.unmount();
  });
});
