import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MINUTE } from "../../src/shared/time";
import { at, foldedBefore, session } from "../stats/plays";
import { changeField } from "./render";
import { statsPage } from "./stats-page";

const NOW = at("2026-12-23T21:40:00Z");

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const played = (appId: number, start: string, minutes: number, over = {}) =>
  session(appId, at(`${start}:00Z`), minutes, { name: `Game ${appId}`, ...over });

/** Something played long before, so the day before is there to compare with. */
const LONG_AGO = played(9, "2025-02-03T20:00", 30);

describe("a day", () => {
  const DAY_BEFORE = [
    LONG_AGO,
    played(3, "2026-12-21T23:30", 60),
    played(1, "2026-12-22T19:00", 65, { flags: { startUncertain: true } }),
    played(2, "2026-12-22T19:30", 48),
    played(1, "2026-12-22T23:30", 60, { id: "late" }),
  ];
  const BAR = ".ql-lanes__session";

  it("puts its sessions over its hours in the order they started, in lanes where they cross", async () => {
    const page = await statsPage({ sessions: DAY_BEFORE });
    await page.step("Period before");
    const bars = page.all(BAR);
    const styled = (name: string) => bars.map((bar) => bar.style.getPropertyValue(name));
    expect(styled("--ql-lane-place")).toEqual(["0", "0", "1", "0"]);
    expect(Number(styled("--ql-lane-from")[1])).toBeCloseTo(19 / 24);
    expect(bars.map((bar) => Object.keys(bar.dataset).filter((k) => !k.startsWith("sh")))).toEqual([
      ["eve"],
      ["doubt"],
      [],
      ["on"],
    ]);
    expect(page.texts(".ql-lanes__hour")).toEqual("0 3 6 9 12 15 18 21 24".split(" "));
    await page.unmount();
  });

  it("names the session in focus beside the title and opens its hours on A", async () => {
    const page = await statsPage({ sessions: DAY_BEFORE });
    await page.step("Period before");
    await act(async () => page.all(BAR)[1].focus());
    expect(page.texts(".ql-title-note")).toEqual(["Game 1 · 7:00 PM – 8:05 PM · 1 h 05 min"]);
    await act(async () => page.all(BAR)[1].click());
    expect(page.texts(".sh-modal__title")).toEqual(["Edit session"]);
    await changeField(page.all(".sh-stepped")[2], "ArrowRight");
    await page.press("button", "Save");
    expect(page.engine.revise).toHaveBeenCalledWith({
      kind: "times",
      session: DAY_BEFORE[2].id,
      activeMs: 70 * MINUTE,
    });
    expect(page.period()).toBe("Tuesday, December 22");
    await page.unmount();
  });

  it("lists the same sessions, and says where the one from the eve counts", async () => {
    const page = await statsPage({ sessions: DAY_BEFORE });
    await page.step("Period before");
    const rows = page.texts(".sh-section .sh-row__desc");
    expect(rows[0]).toMatch(/^From the day before – 12:30 AM · Observed/);
    expect(rows[3]).toMatch(/^11:30 PM – goes on past midnight · Observed/);
    expect(page.texts(".sh-metric")[1]).toContain("Sessions3");
    expect(page.c.textContent).toContain(
      "One comes from the day before: the totals above count it there",
    );
    await page.unmount();
  });

  it("says on the day a session starts that the totals count all of it there", async () => {
    vi.setSystemTime(at("2026-12-16T21:40:00Z"));
    const sessions = [played(1, "2026-12-15T10:00", 30), played(2, "2026-12-15T23:00", 120)];
    const page = await statsPage({ sessions: [LONG_AGO, ...sessions] });
    expect(page.c.textContent).toContain("the totals above count it there");
    await page.step("Period before");
    expect(page.texts(".sh-metric")[0]).toContain("Play time2 h 30 min");
    expect(page.texts(".sh-section .sh-row__meta")).toEqual(["30 min", "1 h 00 min"]);
    expect(page.c.textContent).toContain(
      "One goes on past midnight: the totals above count all of it here",
    );
    await page.language("pt-BR");
    expect(page.c.textContent).toContain(
      "Uma segue depois da meia-noite: os totais acima a contam inteira aqui",
    );
    await page.unmount();
  });

  it("keeps a short session over the next one in its lane", async () => {
    const sessions = [played(1, "2026-12-22T19:00", 1), played(2, "2026-12-22T19:02", 60)];
    const page = await statsPage({ sessions: [LONG_AGO, ...sessions] });
    await page.step("Period before");
    const [short, next] = page.all(BAR).map(({ style }) => ({
      lane: style.getPropertyValue("--ql-lane-place"),
      order: Number(style.zIndex),
    }));
    expect(short.lane).toBe(next.lane);
    expect(short.order).toBeGreaterThan(next.order);
    await page.unmount();
  });

  it("opens a running session's game, as there is nothing to correct yet", async () => {
    const open = [played(1, "2026-12-22T23:40", 1320, { endReason: "open" })];
    const page = await statsPage({ sessions: [LONG_AGO], open });
    expect(page.texts(".sh-row__desc")[0]).toMatch(/^From the day before – now · Observed/);
    await act(async () => page.all(BAR)[0].click());
    expect(page.c.querySelector(".sh-page__title")?.textContent).toBe("Game 1");
    await page.unmount();
  });

  it("shows only totals, and the way to keep more, for a day the history folded", async () => {
    const { sessions, daily } = foldedBefore(DAY_BEFORE.slice(0, 4), at("2026-12-23T00:00:00Z"), 0);
    const openRetention = vi.fn();
    const page = await statsPage({ sessions, daily }, { openRetention });
    await page.step("Period before");
    expect(page.all(BAR)).toHaveLength(0);
    expect(page.texts(".sh-value-row, .sh-row").join()).toContain("Game 11 session · This device");
    await page.press("button", "Keep the detail for longer");
    expect(openRetention).toHaveBeenCalledOnce();
    await page.unmount();
  });
});
