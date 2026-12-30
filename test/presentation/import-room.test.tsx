import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { counts, exported, FIRST, held, importing, NOW, pick, step, store } from "./import-kit";
import { until } from "./session-dialogs";

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const DAYS = ["10", "12", "14"];
const FILE = DAYS.map((day) => ({ game: 1, began: `2026-12-${day}T20:00:00`, minutes: 60 }));

/** The page over a history with room for `room` sessions and no more. */
async function full(room: number) {
  const page = await importing({ programs: { "a.json": exported(FILE) } });
  const previewPlan = page.engine.previewPlan.bind(page.engine);
  vi.spyOn(page.engine, "previewPlan").mockImplementation((plan) =>
    plan.sessions.length > room ? "too-large" : previewPlan(plan),
  );
  await pick(page, FIRST, "a.json");
  await until(() => expect(page.texts(".sh-banner__title")).toHaveLength(1));
  return page;
}

describe("a file the history has no room for", () => {
  it("is told of before anything is stored, with how much of it fits", async () => {
    const page = await full(2);
    expect(page.texts(".sh-banner__title")).toEqual(["There is no room for all of this file"]);
    expect(page.texts(".sh-banner__body")).toEqual([
      "The history has room for the 2 latest sessions, since December 12, 2026. Nothing has been added yet.",
    ]);
    expect(held(page)).toEqual([]);
    await page.unmount();
  });

  it("brings the latest part when the user asks, the rest told as left out", async () => {
    const page = await full(2);
    await page.press(".sh-btn", "Check the 2 latest sessions");
    await until(() => expect(counts(page)).toEqual(["2", "0", "0", "1"]));
    expect(page.c.textContent).toContain("Before the date there is room from");
    await store(page);
    expect(held(page)).toHaveLength(2);
    await page.unmount();
  });

  it("is left alone by Cancel, the one way out where none of it fits", async () => {
    const page = await full(0);
    expect(page.texts(".sh-banner__body")).toEqual([
      "The history on this device has no space for it. Nothing was added.",
    ]);
    expect(page.texts(".sh-page__body .sh-btn")).toEqual(["Cancel"]);
    await page.press(".sh-btn", "Cancel");
    await step(page, "File");
    expect(page.texts(".sh-section__title")).toContain(FIRST);
    await page.unmount();
  });

  it("is told of when it fills up as the file is stored", async () => {
    const page = await importing({ programs: { "a.json": exported(FILE) } });
    await pick(page, FIRST, "a.json");
    await step(page, "Check");
    vi.spyOn(page.engine, "importPlan").mockResolvedValueOnce("too-large");
    await page.press(".sh-btn", "Add 3 sessions");
    await until(() =>
      expect(page.texts(".sh-banner__title")).toEqual(["There is no room for all of this file"]),
    );
    await page.unmount();
  });
});
