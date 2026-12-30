import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { at, session } from "../stats/plays";
import { changingPage, statsPage } from "./stats-page";

const NOW = at("2026-12-23T21:40:00Z");

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const played = (appId: number, start: string, minutes: number, over = {}) =>
  session(appId, at(`${start}:00Z`), minutes, { name: `Game ${appId}`, ...over });

const SESSIONS = [played(1, "2026-12-23T10:00", 60), played(2, "2026-12-23T16:00", 30)];

type Page = Pick<Awaited<ReturnType<typeof changingPage>>, "texts">;

/** The state's choice as it reads, without its arrow. */
const chip = (page: Page, label = "State") =>
  page
    .texts(".sh-chip")
    .find((text) => text?.startsWith(label))
    ?.replace("▾", "");
type Changing = Awaited<ReturnType<typeof changingPage>>;

const kept = (page: Changing) => page.engine.historyView()?.view.notes?.states ?? [];
const games = (page: Changing) => page.texts(".sh-bar-list__label");

describe("a game's state", () => {
  it("is none until the user gives one at the top of the game's detail", async () => {
    const page = await changingPage(SESSIONS, { game: 1 });
    expect(chip(page)).toBe("StateNo state");
    await page.press(".sh-chip", "State");
    expect(page.texts("[role=option]")).toEqual([
      "Playing",
      "Finished",
      "Paused",
      "Want to play",
      "✓No state",
    ]);
    await page.press("[role=option]", "Paused");
    expect(chip(page)).toBe("StatePaused");
    expect(kept(page)).toEqual([{ appId: 1, state: "paused", at: NOW }]);
    await page.unmount();
  });

  it("changes to another and goes away with No state", async () => {
    const page = await changingPage(SESSIONS, { game: 1 });
    await page.choose("State", "Playing");
    await page.choose("State", "Want to play");
    expect(kept(page).map(({ state }) => state)).toEqual(["wanted"]);
    await page.choose("State", "No state");
    expect(chip(page)).toBe("StateNo state");
    expect(kept(page)).toEqual([]);
    await page.unmount();
  });

  it("tags the game beside its name in the period's games, in the language shown", async () => {
    const page = await changingPage(SESSIONS);
    expect(games(page)).toEqual(["Game 1", "Game 2"]);
    await act(() => page.engine.setGameState(2, "finished"));
    expect(games(page)).toEqual(["Game 1", "Game 2Finished"]);
    expect(page.all(".sh-bar-list__label .sh-tag")[0].dataset.shTone).toBe("ok");
    await page.language("pt-BR");
    expect(games(page)).toEqual(["Game 1", "Game 2Concluído"]);
    await page.press(".sh-bar-list__item", "Game 2");
    expect(chip(page, "Estado")).toBe("EstadoConcluído");
    await page.unmount();
  });

  it("belongs to the account the page counts, and to no account while it counts them all", async () => {
    const [ana, bia] = ["a".repeat(32), "b".repeat(32)];
    const both = [
      played(1, "2026-12-23T10:00", 60, { account: ana }),
      played(1, "2026-12-23T16:00", 30, { account: bia }),
    ];
    const page = await changingPage(both, { game: 1 });
    await page.choose("State", "Playing");
    await page.choose("Accounts", "Another account 2");
    expect(chip(page)).toBe("StateNo state");
    await page.choose("State", "Finished");
    expect(kept(page)).toEqual([
      { appId: 1, state: "playing", at: NOW },
      { appId: 1, account: bia, state: "finished", at: NOW },
    ]);
    await page.choose("Accounts", "All accounts");
    expect(chip(page)).toBe("StatePlaying");
    await page.unmount();
  });

  it("says so over the sessions when the history does not take it", async () => {
    const page = await statsPage({ sessions: SESSIONS }, { game: 1 });
    Object.assign(page.engine, { setGameState: vi.fn(async () => false) });
    await page.choose("State", "Paused");
    expect(page.engine.setGameState).toHaveBeenCalledWith(1, "paused", null);
    expect(page.texts(".ql-change .sh-banner__title")).toEqual(["The state was not saved"]);
    expect(chip(page)).toBe("StateNo state");
    await page.unmount();
  });
});
