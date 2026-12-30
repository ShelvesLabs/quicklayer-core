import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { key } from "./render";
import { action, isOff, NOW, notice, type Page, played, sessionRows } from "./session-dialogs";
import { changingPage, statsPage } from "./stats-page";

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const SESSIONS = [played(1, "2026-12-23T10:00", 60), played(2, "2026-12-23T16:00", 30)];

const END = 1;
const PLAYED = 2;

async function step(page: Page, field: number, arrow: "ArrowLeft" | "ArrowRight", times = 1) {
  for (let n = 0; n < times; n++) await key(page.all(".sh-modal .sh-stepped")[field], arrow);
}

const fields = (page: Page) =>
  page.all(".sh-modal input.sh-input__field").map((input) => (input as HTMLInputElement).value);

const banner = (page: Page) => ({
  title: page.texts(".sh-modal .sh-banner__title")[0],
  body: page.texts(".sh-modal .sh-banner__body")[0],
});

const openAdd = (page: Page) => page.press(".sh-section button", "Add a session");

describe("adding a session", () => {
  it("opens from a game's sessions on an hour of today, the game in its title", async () => {
    const page = await changingPage(SESSIONS, { game: 1 });
    await openAdd(page);
    expect(page.texts(".sh-modal__title")).toEqual(["Add a session of Game 1"]);
    expect(fields(page)).toEqual(["8:00 PM", "9:00 PM", "1:00"]);
    expect(page.c.querySelector(".sh-modal")?.contains(document.activeElement)).toBe(true);
    expect(page.c.textContent).toContain("It will say “Added by you”, with no battery reading.");
    expect(isOff(action(page))).toBe(false);
    await page.unmount();
  });

  it("leaves the first focus on the game's state, and gives it back to its button on B", async () => {
    const page = await changingPage(SESSIONS, { game: 1 });
    expect(document.activeElement?.textContent).toContain("State");
    const button = page.all(".sh-section button").find((el) => el.textContent === "Add a session");
    await act(async () => button?.focus());
    await openAdd(page);
    await page.cancel();
    expect(page.all(".sh-modal")).toEqual([]);
    expect(document.activeElement?.textContent).toBe("Add a session");
    await page.unmount();
  });

  it("adds it, tags it in the list and takes it back on Undo", async () => {
    const page = await changingPage(SESSIONS, { game: 1 });
    await openAdd(page);
    await page.press("button", "Add");
    expect(page.all(".sh-modal")).toEqual([]);
    expect(notice(page)).toEqual({
      title: "Session added",
      body: "Game 1, Wed, Dec 23, 8:00 PM, 1 h 00 min",
      buttons: ["Undo"],
    });
    const added = page
      .all(".sh-section .sh-row")
      .find((row) => row.textContent?.includes("8:00 PM"));
    expect(added?.querySelector(".sh-tag")?.textContent).toBe("Added by you");
    expect(added?.textContent).not.toContain("Corrected");
    expect(added?.textContent?.match(/Added by you/g)).toHaveLength(1);
    await page.press(".ql-change button", "Undo");
    expect(page.all(".sh-section .sh-tag")).toEqual([]);
    expect(page.texts(".sh-section .sh-row").filter((row) => row?.includes("8:00 PM"))).toEqual([]);
    await page.unmount();
  });

  it("says why the hours are refused and keeps Add off, until they fit", async () => {
    const page = await changingPage([...SESSIONS, played(1, "2026-12-23T20:30", 20)], { game: 1 });
    await openAdd(page);
    expect(banner(page)).toEqual({
      title: "This time is taken",
      body: "Game 1 already has a session from 8:30 PM to 8:50 PM on this day. Change the times, or join the two.",
    });
    expect(isOff(action(page))).toBe(true);
    await page.press("button", "Add");
    expect(page.texts(".sh-modal__title")).toEqual(["Add a session of Game 1"]);
    await step(page, END, "ArrowLeft", 6);
    expect(banner(page).title).toBe("These times don't fit");
    await step(page, PLAYED, "ArrowLeft", 6);
    expect(fields(page)).toEqual(["8:00 PM", "8:30 PM", "0:30"]);
    expect(page.all(".sh-modal .sh-banner")).toEqual([]);
    expect(isOff(action(page))).toBe(false);
    await page.unmount();
  });

  it("names the game still running when the hours run into it", async () => {
    const open = [played(1, "2026-12-23T20:28", 72, { endReason: "open" })];
    const page = await statsPage({ sessions: SESSIONS, open }, { game: 1 });
    const crossed = { ok: false, reason: "crosses" } as const;
    vi.mocked(page.engine.previewRevision).mockReturnValue(crossed);
    await page.press(".sh-section button", "Add a session");
    expect(page.texts(".sh-modal .sh-banner__body")).toEqual([
      "Game 1 has been running since 8:28 PM. Choose hours that end before it.",
    ]);
    await page.unmount();
  });

  it("only warns when another game ran in those hours, and adds all the same", async () => {
    const page = await changingPage([...SESSIONS, played(2, "2026-12-23T20:15", 30)], { game: 1 });
    await openAdd(page);
    expect(banner(page)).toEqual({
      title: "Game 2 was running then",
      body: "You can add it anyway: the shared time counts once in the total.",
    });
    await page.press("button", "Add");
    expect(notice(page).title).toBe("Session added");
    await page.unmount();
  });

  it("asks which game from a day's sessions, the one played last to begin with", async () => {
    const page = await changingPage(SESSIONS);
    await openAdd(page);
    expect(page.texts(".sh-modal__title")).toEqual(["Add a session"]);
    const game = page.all(".sh-modal .sh-row")[0];
    expect(game.textContent).toBe("GameGame 2");
    await page.press("button", "Add");
    expect(notice(page).body).toBe("Game 2, Wed, Dec 23, 8:00 PM, 1 h 00 min");
    expect(sessionRows(page).at(-1)).toMatch(/^Game 28:00 PM – 9:00 PM · Added by you/);
    await page.unmount();
  });

  it("opens soon after midnight on the hour that has just ended", async () => {
    vi.setSystemTime(new Date("2026-12-24T00:12:00Z"));
    const page = await changingPage(SESSIONS, { game: 1 });
    await openAdd(page);
    expect(page.texts(".sh-modal .sh-row")[0]).toContain("Dec 23, 2026");
    expect(fields(page)).toEqual(["11:10 PM", "12:10 AM", "1:00"]);
    expect(page.texts(".sh-modal .ql-fields")[0]).toContain("Thu, Dec 24");
    expect(isOff(action(page))).toBe(false);
    await page.unmount();
  });

  it("is written in Portuguese too", async () => {
    const page = await changingPage(SESSIONS, { game: 1 });
    await page.language("pt-BR");
    await page.press(".sh-section button", "Criar sessão");
    expect(page.texts(".sh-modal__title")).toEqual(["Criar sessão de Game 1"]);
    expect(page.c.textContent).toContain(
      "Ela aparece como “Criada por você”, sem leitura de bateria.",
    );
    expect(action(page)?.textContent).toBe("Criar");
    await page.unmount();
  });
});
