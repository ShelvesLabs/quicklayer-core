import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOUR } from "../../src/shared/time";
import { at, OTHER, session } from "../stats/plays";
import { statsPage } from "./stats-page";

const NOW = at("2026-12-23T21:40:00Z");

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const played = (appId: number, start: string, minutes: number, over = {}) =>
  session(appId, at(`${start}:00Z`), minutes, { name: `Game ${appId}`, ...over });

const SESSIONS = [
  played(1, "2026-12-14T20:00", 60),
  played(1, "2026-12-21T20:00", 45),
  played(1, "2026-12-22T19:00", 65),
];

describe("a game's time with no date", () => {
  const earlier = [{ appId: 1, origin: "file", activeMs: 61 * HOUR, at: NOW }];

  it("has a line of its own in the detail and enters nothing else", async () => {
    const without = await statsPage({ sessions: SESSIONS });
    const page = await statsPage({ sessions: SESSIONS, earlier });
    await without.tab("Week");
    await page.tab("Week");
    expect(page.c.textContent).toBe(without.c.textContent);
    await page.press(".sh-bar-list__item", "Game 1");
    expect(page.texts(".sh-row").slice(-2)).toEqual([
      "Sum of the sessionsIn the history since December 14, 20262 h 50 min",
      "Earlier timeImported · has no dates, so it is in no period, chart or streak61 h 00 min",
    ]);
    await page.unmount();
    await without.unmount();
  });
});

it("tells the history's own play from an import and from another device", async () => {
  const page = await statsPage({
    sessions: [
      played(1, "2026-12-23T10:00", 60),
      played(1, "2026-12-23T12:00", 60, { id: "there", device: OTHER }),
      played(1, "2026-12-23T14:00", 60, { id: "file", device: "file", origin: "file" }),
    ],
  });
  expect(page.texts(".sh-row__label")).toEqual(
    expect.arrayContaining(["This device", "Another device", "Imported"]),
  );
  expect(page.texts(".sh-row__desc").some((facts) => facts?.includes("Imported"))).toBe(true);
  await page.unmount();
});

it("writes the battery one game used to the minute, as a period's does", async () => {
  const battery = { state: "discharge", from: 80, to: 62 };
  const page = await statsPage({ sessions: [played(1, "2026-12-23T10:00", 80, { battery })] });
  await page.press(".sh-bar-list__item", "Game 1");
  expect(page.texts(".sh-row")).toContain("Battery18% used in 1 h 20 min on battery");
  await page.unmount();
});
