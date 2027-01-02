import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAY, MINUTE } from "../../src/shared/time";
import { at, foldedBefore, OTHER, session } from "../stats/plays";
import { statsPage } from "./stats-page";

// A Wednesday.
const NOW = at("2026-12-23T21:40:00Z");

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const played = (appId: number, start: string, minutes: number, over = {}) =>
  session(appId, at(`${start}:00Z`), minutes, { name: `Game ${appId}`, ...over });

/** Something played long before, so every period here has one before it. */
const LONG_AGO = played(9, "2025-02-03T20:00", 30);

/** This week and the last one. */
const WEEKS = [
  LONG_AGO,
  played(1, "2026-12-14T20:00", 60),
  played(2, "2026-12-19T20:00", 90),
  played(1, "2026-12-21T20:00", 45),
  played(1, "2026-12-22T19:00", 65),
  played(2, "2026-12-22T19:30", 48),
];

const METRIC = ".sh-metric";
const COLUMN = ".sh-column-chart__column";
const LINE = ".sh-bar-list__item";

describe("a period beside the one before it", () => {
  it("shows the change and the earlier number under each total", async () => {
    const page = await statsPage({ sessions: WEEKS });
    await page.tab("Week");
    expect(page.period()).toMatch(/^Mon, Dec 21\s–\sSun, Dec 27$/);
    expect(page.texts(METRIC)).toEqual([
      "Play time2 h 03 min▲Up+1 h 03 minLast week: 1 h 00 min",
      "Sessions3▲Up+2Last week: 1",
      "Days played2▲Up+1Last week: 1",
      "Games2Last week: 1",
    ]);
    expect(page.c.textContent).toContain("Compared up to the same point: Wed, Dec 16, 9:40 PM");
    await page.unmount();
  });

  it("draws the whole period before as a line, over the days still to come too", async () => {
    const page = await statsPage({ sessions: WEEKS });
    await page.tab("Week");
    expect(page.texts(COLUMN)).toEqual([
      "45 minMon",
      "1 h 18 minTue",
      "0 minWed",
      "–Thu",
      "–Fri",
      "–Sat",
      "–Sun",
    ]);
    expect(page.texts(".sh-meter__item")).toEqual(["This week", "Last week"]);
    const points = page.c.querySelector(".sh-chart-line polyline")?.getAttribute("points");
    const heights = points?.split(" ").map((point) => Number(point.split(",")[1]));
    expect(heights?.map((y) => y < 100)).toEqual([true, false, false, false, false, true, false]);
    await page.unmount();
  });

  it("says about when what came before the same point is an estimate", async () => {
    const idle = { activeMs: 60 * MINUTE, idleMs: 60 * MINUTE };
    const page = await statsPage({
      sessions: [LONG_AGO, played(1, "2026-12-22T21:00", 120, idle)],
    });
    expect(page.texts(METRIC)[0]).toBe("Play time0 min▼Downabout −20 minYesterday: 20 min");
    await page.unmount();
  });

  it("leaves about out of a change under a minute", async () => {
    const idle = { activeMs: MINUTE, idleMs: 119 * MINUTE };
    const page = await statsPage({
      sessions: [LONG_AGO, played(1, "2026-12-22T21:00", 120, idle)],
    });
    expect(page.texts(METRIC)[0]).toBe(
      "Play time0 min▼Down−under a minuteYesterday: under a minute",
    );
    await page.unmount();
  });

  it("compares nothing with a time before the history", async () => {
    const page = await statsPage({ sessions: WEEKS.slice(1) });
    await page.tab("Month");
    expect(page.texts(METRIC)[0]).toBe("Play time4 h 33 min");
    expect(page.c.querySelector(".sh-chart-line")).toBeNull();
    expect(page.texts(".sh-banner")).toEqual([
      "The numbers count from December 14, 2026, when the history startsThere is nothing before it to compare with.",
    ]);
    await page.unmount();
  });

  it("compares nothing with a time before the account's first play", async () => {
    const [ana, bia] = ["a", "b"].map((id) => id.repeat(32));
    const sessions = WEEKS.map((s) => ({ ...s, account: s.start < NOW - 5 * DAY ? ana : bia }));
    const page = await statsPage({ sessions }, {}, [bia, ana]);
    await page.tab("Week");
    expect(page.texts(METRIC)[1]).toBe("Sessions3");
    await page.choose("Accounts", "All accounts");
    expect(page.texts(METRIC)[1]).toBe("Sessions3▲Up+2Last week: 1");
    await page.unmount();
  });
});

describe("moving through the periods", () => {
  it("steps back to the one before the history and no further, and forward to now", async () => {
    const page = await statsPage({ sessions: WEEKS.slice(1) });
    const arrow = (name: string) => page.c.querySelector(`[aria-label="Period ${name}"]`);
    await page.tab("Month");
    expect(arrow("after")?.getAttribute("aria-disabled")).toBe("true");
    await page.step("Period before");
    expect(page.period()).toBe("November 2026");
    expect(page.texts(METRIC)).toEqual(
      ["Play time", "Sessions", "Days played", "Games"].map((label) => `${label}No data`),
    );
    expect(arrow("before")?.getAttribute("aria-disabled")).toBe("true");
    await page.press("button", "Go to December 2026");
    expect(page.period()).toBe("December 2026");
    await page.unmount();
  });

  it("opens a month's day and a year's month from their columns, and back from each", async () => {
    const page = await statsPage({ sessions: WEEKS });
    await page.tab("Year");
    await page.press(COLUMN, "Dec");
    expect(page.period()).toBe("December 2026");
    await page.press(COLUMN, "22");
    expect(page.period()).toBe("Tuesday, December 22");
    await page.cancel();
    expect(page.period()).toBe("December 2026");
    await page.step("Back");
    expect(page.period()).toBe("2026");
    await page.step("Back");
    expect(page.goBack).toHaveBeenCalledOnce();
    await page.unmount();
  });

  it("opens nothing from a day still to come", async () => {
    const page = await statsPage({ sessions: WEEKS });
    await page.tab("Week");
    await page.press(COLUMN, "Fri");
    expect(page.period()).toMatch(/^Mon, Dec 21/);
    await page.unmount();
  });
});

describe("a range", () => {
  it("opens on the last seven days and moves by its shortcuts", async () => {
    const page = await statsPage({ sessions: WEEKS });
    await page.tab("Range");
    expect(page.period()).toMatch(/^Thu, Dec 17\s–\sWed, Dec 23$/);
    expect(page.texts(METRIC)[1]).toBe("Sessions4▲Up+3The 7 days before: 1");
    await page.press("[role=radio]", "Last 90 days");
    expect(page.texts(".sh-section__title")).toContain("Time by week");
    expect(page.texts(COLUMN)).toHaveLength(13);
    await page.press(COLUMN, "Dec 11");
    expect(page.period()).toMatch(/^Fri, Dec 11\s–\sThu, Dec 17$/);
    await page.unmount();
  });

  it("moves both dates when one passes the other", async () => {
    const page = await statsPage({ sessions: WEEKS });
    await page.tab("Range");
    await page.press(".sh-row", "To");
    await page.press(".sh-day", "14");
    expect(page.period()).toMatch(/^Mon, Dec 14$/);
    expect(page.texts(METRIC)[1]).toContain("Sessions1");
    await page.unmount();
  });
});

describe("the charts", () => {
  it("show the hours and the weekdays by their buttons", async () => {
    const page = await statsPage({ sessions: WEEKS });
    await page.tab("Week");
    await page.press("[role=radio]", "Hours");
    expect(page.texts(COLUMN)).toHaveLength(24);
    expect(page.texts(COLUMN)[19]).toMatch(/^7:00\sPM · 1 h 30 min$/);
    await page.press("[role=radio]", "Weekdays");
    expect(page.texts(COLUMN).slice(0, 4)).toEqual([
      "45 minMon",
      "1 h 18 minTue",
      "0 minWed",
      "No dataThu",
    ]);
    await page.unmount();
  });

  it("say how many sessions have no hours, or that none has", async () => {
    const old = foldedBefore(WEEKS, at("2026-12-22T00:00:00Z"), 0);
    const page = await statsPage({ sessions: old.sessions, daily: old.daily });
    await page.tab("Month");
    await page.press("[role=radio]", "Hours");
    expect(page.c.textContent).toContain(
      "From 2 sessions with their hours; 3 older keep only the day's total",
    );
    await page.unmount();
  });
});

describe("the games of a period", () => {
  const many = Array.from({ length: 7 }, (_, i) =>
    played(i + 1, `2026-12-23T0${i + 1}:00`, 10 + i),
  );

  it("are searched and ordered with the totals as they were", async () => {
    const page = await statsPage({ sessions: [LONG_AGO, ...many] });
    const names = () => page.texts(`${LINE} .sh-bar-list__label`);
    const totals = page.texts(METRIC);
    expect(names()[0]).toBe("Game 7");
    await page.choose("Sort", "Name");
    expect(names()[0]).toBe("Game 1");
    const field = page.c.querySelector("input") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "e 3");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(names()).toEqual(["Game 3"]);
    expect(page.c.textContent).toContain("1 of 7 games · the totals don't change");
    expect(page.texts(METRIC)).toEqual(totals);
    await page.unmount();
  });

  it("never pass the whole, even open on two devices at once", async () => {
    const page = await statsPage({
      sessions: [
        played(1, "2026-12-23T10:00", 60),
        played(1, "2026-12-23T10:00", 60, { id: "there", device: OTHER }),
      ],
    });
    expect(page.texts(LINE)).toEqual(["Game 12 sessions · 100%2 h 00 min"]);
    expect(page.c.textContent).toContain("Time played at the same time counts once");
    await page.unmount();
  });
});

describe("the filters", () => {
  const GROUPS = [{ id: "short", label: "Short nights", games: new Set([2]) }];

  it("narrow every number by device and by a set of games", async () => {
    const sessions = [...WEEKS, played(3, "2026-12-23T09:00", 30, { device: OTHER })];
    const page = await statsPage({ sessions }, { groups: GROUPS });
    await page.tab("Week");
    expect(page.texts(".sh-chips .sh-chip__label")).toEqual(["Device", "Games"]);
    await page.choose("Device", "Another device");
    expect(page.texts(METRIC)[0]).toBe("Play time30 min");
    await page.choose("Device", "All devices");
    await page.choose("Games", "Short nights");
    expect(page.texts(LINE)).toEqual(["Game 21 session · 100%48 min"]);
    await page.unmount();
  });

  it("offer their own way out when they leave a period empty", async () => {
    const page = await statsPage({ sessions: WEEKS }, { groups: GROUPS });
    await page.choose("Games", "Short nights");
    expect(page.c.textContent).toContain("Only the play the filters let through is counted");
    await page.press(".sh-row", "Clear the filters");
    expect(page.c.textContent).not.toContain("Clear the filters");
    await page.unmount();
  });

  it("leave the sets of games out of one game's detail, which counts the game whole", async () => {
    const sessions = [played(1, "2026-12-21T20:00", 45), played(1, "2026-12-22T19:00", 60)];
    const elsewhere = played(2, "2026-12-22T21:00", 30, { device: OTHER });
    const page = await statsPage({ sessions: [...sessions, elsewhere] }, { groups: GROUPS });
    await page.tab("Week");
    await page.press(LINE, "Game 1");
    expect(page.texts(".sh-chips .sh-chip__label")).toEqual(["State", "Device"]);
    const rows = page.texts(".sh-row");
    expect(rows.slice(1, 3)).toEqual(["Play time1 h 45 min", "Sessions2"]);
    expect(page.texts(".sh-row__meta")).toEqual(["1 h 00 min", "45 min"]);
    expect(rows.at(-1)).toMatch(/^Sum of the sessions.*1 h 45 min$/);
    await page.unmount();
  });

  it("say no data, never no play, for a period before the chosen device's first play", async () => {
    const sessions = [...WEEKS, played(3, "2026-12-23T09:00", 30, { device: OTHER })];
    const page = await statsPage({ sessions });
    await page.tab("Week");
    await page.step("Period before");
    await page.choose("Device", "Another device");
    expect(page.texts(`${METRIC} .sh-metric__value`)).toEqual(Array(4).fill("No data"));
    expect(page.texts(".sh-banner__title")).toEqual([
      "With these filters, the history starts on December 23, 2026",
    ]);
    await page.language("pt-BR");
    expect(page.texts(".sh-banner__title")).toEqual([
      "Com estes filtros, o histórico começa em 23 de dezembro de 2026",
    ]);
    await page.unmount();
  });

  it("stay away with nothing to choose from", async () => {
    const page = await statsPage({ sessions: WEEKS });
    expect(page.c.querySelector(".sh-page__body .sh-chips")).toBeNull();
    await page.unmount();
  });
});

describe("the focus between levels", () => {
  const focused = () => document.activeElement?.textContent;

  it("goes into what opens and back to the line it was opened from", async () => {
    const page = await statsPage({ sessions: WEEKS });
    await page.tab("Week");
    const line = page.all(LINE)[1];
    line.focus();
    await act(async () => line.click());
    expect(focused()).toContain("State");
    await page.cancel();
    expect(focused()).toBe(line.textContent);
    await page.unmount();
  });

  it("goes back to the column a day was opened from", async () => {
    const page = await statsPage({ sessions: WEEKS });
    await page.tab("Month");
    const column = page.all(COLUMN)[21];
    column.focus();
    await act(async () => column.click());
    expect(focused()).toContain("Now playing");
    await page.cancel();
    expect(focused()).toBe(column.textContent);
    await page.unmount();
  });

  it("stays on the page when the button pressed goes away", async () => {
    const page = await statsPage({ sessions: WEEKS.slice(1) });
    await page.tab("Month");
    await page.step("Period before");
    await page.press("button", "Go to December 2026");
    expect(focused()).toContain("Now playing");
    await page.unmount();
  });

  it("lands on the nearest stop when the page got shorter than the place it left", async () => {
    const today = [1, 2, 3].map((game) => played(game, `2026-12-23T1${game}:00`, 30));
    const elsewhere = played(4, "2026-12-20T09:00", 30, { device: OTHER });
    const page = await statsPage({ sessions: [LONG_AGO, ...today, elsewhere] });
    const line = page.all(LINE).at(-1);
    line?.focus();
    await act(async () => line?.click());
    await page.choose("Device", "Another device");
    await page.cancel();
    expect(page.all(LINE)).toHaveLength(0);
    expect(focused()).toBe("As of 9:40 PM");
    await page.unmount();
  });

  it("finds the chart and the list as they were left", async () => {
    const page = await statsPage({ sessions: WEEKS });
    await page.tab("Week");
    await page.press("[role=radio]", "Weekdays");
    await page.choose("Sort", "Name");
    await page.press(LINE, "Game 1");
    await page.cancel();
    expect(page.texts(".sh-section__title")).toContain("Average by weekday");
    expect(page.texts(LINE)[0]).toContain("Game 1");
    await page.unmount();
  });
});

describe("the page's work", () => {
  it("reads the history once until it changes, and never after the page closes", async () => {
    const page = await statsPage({ sessions: WEEKS });
    for (const name of ["Week", "Month", "Year", "Range", "Day"]) await page.tab(name);
    expect(page.historyView).toHaveBeenCalledTimes(1);
    await act(async () => page.state.set({ revision: 2 }));
    expect(page.historyView).toHaveBeenCalledTimes(2);
    await page.unmount();
    page.state.set({ revision: 3 });
    vi.setSystemTime(NOW + DAY);
    expect(page.historyView).toHaveBeenCalledTimes(2);
  });
});
