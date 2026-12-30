import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MINUTE, type SessionChange } from "../../src/index";
import { at, session } from "../stats/plays";
import { click } from "./render";
import { changingPage, pageOver } from "./stats-page";

const NOW = at("2026-12-23T21:40:00Z");

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const played = (appId: number, start: string, minutes: number) =>
  session(appId, at(`${start}:00Z`), minutes, { name: `Game ${appId}` });

const [OLD, MORNING, EVENING] = [
  played(1, "2026-12-10T22:00", 35),
  played(1, "2026-12-11T10:00", 60),
  played(2, "2026-12-12T16:00", 30),
];
const SESSIONS = [OLD, MORNING, EVENING];

type Page = Awaited<ReturnType<typeof changingPage>>;
type Open = Parameters<typeof changingPage>[1];

/** Makes a change at the time given, never before the last one. */
async function change(page: Page, when: string, made: SessionChange) {
  vi.setSystemTime(at(`${when}:00Z`));
  const outcome = await act(() => page.engine.revise(made));
  if (!outcome.ok) throw new Error(outcome.reason);
}

/** A page over three changes: a move ten days ago, a correction yesterday, a deletion today. */
async function changed(open: Open) {
  vi.setSystemTime(at("2026-12-13T07:00:00Z"));
  const page = await changingPage(SESSIONS);
  await change(page, "2026-12-13T08:00", {
    kind: "move",
    sessions: [OLD.id],
    appId: 2,
    name: "Game 2",
  });
  await change(page, "2026-12-22T09:00", {
    kind: "times",
    session: MORNING.id,
    activeMs: 45 * MINUTE,
  });
  await change(page, "2026-12-23T21:38", { kind: "exclude", sessions: [EVENING.id] });
  vi.setSystemTime(NOW);
  await page.unmount();
  return pageOver(page.engine, open);
}

const rows = (page: Page) =>
  page.all(".sh-page__body .sh-row").map((row) => ({
    name: row.querySelector(".ql-name")?.firstChild?.textContent,
    what: row.querySelector(".sh-tag")?.textContent,
    detail: row.querySelector(".sh-row__desc")?.textContent,
    undo: row.querySelector(".sh-btn")?.textContent ?? row.querySelector(".ql-dim")?.textContent,
  }));

const focused = () => document.activeElement?.textContent;

const kept = (page: Page) => page.engine.historyView()?.view.sessions ?? [];

describe("the changes the user made", () => {
  it("are listed the newest first, each with what it was, when, and its undo", async () => {
    const page = await changed({ screen: "changes" });
    expect(page.texts(".sh-page__title")).toEqual(["Changes you made"]);
    expect(page.period()).toBe("All games");
    expect(rows(page)).toEqual([
      {
        name: "Game 2",
        what: "Deleted",
        detail: "Sat, Dec 12, 4:00 PM · 30 min · Today 9:38 PM",
        undo: "Undo",
      },
      {
        name: "Game 1",
        what: "Corrected",
        detail: "Fri, Dec 11, 10:00 AM · 1 h 00 min → 45 min · Yesterday 9:00 AM",
        undo: "Undo",
      },
      {
        name: "Game 2",
        what: "Moved here from Game 1",
        detail: "Thu, Dec 10, 10:00 PM · 35 min · Dec 13",
        undo: "Undo",
      },
    ]);
    await page.unmount();
  });

  it("take one back with its undo, which is then no longer offered", async () => {
    const page = await changed({ screen: "changes" });
    await click(page.all(".sh-page__body .sh-row .sh-btn")[0]);
    expect(page.texts(".ql-change .sh-banner__title")).toEqual(["Change undone"]);
    expect(page.texts(".ql-change .sh-banner__body")).toEqual(["Sat, Dec 12, 4:00 PM · 30 min"]);
    expect(rows(page).map(({ what, undo }) => [what, undo])).toEqual([
      ["Deleted", "Undone"],
      ["Corrected", "Undo"],
      ["Moved here from Game 1", "Undo"],
    ]);
    expect(kept(page).map(({ id }) => id)).toContain(EVENING.id);
    expect(page.c.querySelector(".ql-change")?.contains(document.activeElement)).toBe(true);
    await page.unmount();
  });

  it("say what each kind of change did, to one session or to several", async () => {
    vi.setSystemTime(at("2026-12-13T07:00:00Z"));
    const page = await changingPage(SESSIONS, { screen: "changes" });
    const sessions = () => kept(page);
    await change(page, "2026-12-13T08:00", {
      kind: "add",
      appId: 3,
      name: "Game 3",
      start: at("2026-12-12T09:00:00Z"),
      end: at("2026-12-12T09:30:00Z"),
      activeMs: 20 * MINUTE,
    });
    const added = sessions().find(({ appId }) => appId === 3)?.revised?.[0] ?? "";
    const cut = at("2026-12-11T10:30:00Z");
    await change(page, "2026-12-13T08:01", { kind: "split", session: MORNING.id, cut });
    const halves = sessions().filter(({ start, end }) => start === cut || end === cut);
    await change(page, "2026-12-13T08:02", { kind: "join", sessions: halves.map(({ id }) => id) });
    await change(page, "2026-12-13T08:03", { kind: "exclude", sessions: [OLD.id] });
    await change(page, "2026-12-13T08:04", { kind: "include", sessions: [OLD.id] });
    await change(page, "2026-12-13T08:05", { kind: "exclude", sessions: [OLD.id, EVENING.id] });
    await change(page, "2026-12-13T08:06", { kind: "undo", revision: added });
    expect(rows(page)).toEqual([
      {
        name: "2 games",
        what: "2 sessions deleted",
        detail: "Dec 10 to Dec 12 · 1 h 05 min · Today 8:05 AM",
        undo: "Undo",
      },
      {
        name: "Game 1",
        what: "Brought back",
        detail: "Thu, Dec 10, 10:00 PM · 35 min · Today 8:04 AM",
        undo: "Undo",
      },
      {
        name: "Game 1",
        what: "Deleted",
        detail: "Thu, Dec 10, 10:00 PM · 35 min · Today 8:03 AM",
        undo: "Undo",
      },
      {
        name: "Game 1",
        what: "2 sessions joined",
        detail: "Fri, Dec 11, 10:00 AM · 1 h 00 min · Today 8:02 AM",
        undo: "Undo",
      },
      {
        name: "Game 1",
        what: "Split in two",
        detail: "Fri, Dec 11, 10:00 AM · split at 10:30 AM · Today 8:01 AM",
        undo: "Undo",
      },
      {
        name: "Game 3",
        what: "Added",
        detail: "Sat, Dec 12, 9:00 AM · 20 min · Today 8:00 AM",
        undo: "Undone",
      },
    ]);
    await page.unmount();
  });

  it("say so when there are none", async () => {
    const page = await changingPage(SESSIONS, { screen: "changes" });
    expect(page.texts(".sh-empty__title")).toEqual(["No changes yet"]);
    expect(page.all(".sh-page__body .sh-row")).toEqual([]);
    await page.unmount();
  });

  it("are written in the user's language", async () => {
    const page = await changed({ screen: "changes" });
    await page.language("pt-BR");
    expect(page.texts(".sh-page__title")).toEqual(["Mudanças que você fez"]);
    expect(rows(page).map(({ what, undo }) => [what, undo])).toEqual([
      ["Excluída", "Desfazer"],
      ["Corrigida", "Desfazer"],
      ["Veio de Game 1", "Desfazer"],
    ]);
    await page.unmount();
  });
});

describe("the page of changes", () => {
  it("opens on every game's changes when asked to, and back from it leaves the page", async () => {
    const page = await changed({ screen: "changes" });
    expect(focused()).toContain("Game 2Deleted");
    await page.cancel();
    expect(page.goBack).toHaveBeenCalledTimes(1);
    await page.unmount();
  });

  it("opens from a game's detail with that game's changes, and goes back to its row", async () => {
    const page = await changed({ game: 1 });
    const row = page.all(".sh-row").find((el) => el.textContent?.includes("Changes you made"));
    expect(row?.textContent).toBe("Changes you madeSee each one and undo it2");
    await act(async () => row?.focus());
    await click(row);
    expect(page.texts(".sh-page__title")).toEqual(["Changes you made"]);
    expect(page.period()).toBe("Game 1");
    expect(rows(page).map(({ name, what }) => [name, what])).toEqual([
      ["Game 1", "Corrected"],
      ["Game 1", "Moved to Game 2"],
    ]);
    expect(focused()).toContain("Game 1Corrected");
    await page.cancel();
    expect(page.texts(".sh-page__title")).toEqual(["Game 1"]);
    expect(focused()).toContain("Changes you made");
    expect(page.goBack).not.toHaveBeenCalled();
    await page.unmount();
  });

  it("is not offered by a game nothing was changed in", async () => {
    const page = await changingPage(SESSIONS, { game: 1 });
    expect(page.c.textContent).not.toContain("Changes you made");
    await page.unmount();
  });
});
