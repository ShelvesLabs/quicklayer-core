import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HISTORY_IMPORTERS, MINUTE } from "../../src/index";
import {
  ACCOUNT,
  back,
  checking,
  counts,
  exported,
  FIRST,
  focused,
  held,
  importing,
  NOW,
  pick,
  played,
  pressIn,
  type Page,
  rows,
  type Row,
  SECOND,
  step,
  store,
  tables,
} from "./import-kit";
import { until } from "./session-dialogs";

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const row = (game: number, day: string, minutes = 60, more: Partial<Row> = {}): Row => ({
  game,
  began: `2026-12-${day}T20:00:00`,
  minutes,
  ...more,
});

const add = (page: Page) => page.all(".sh-btn[data-sh-variant=primary]").at(-1);
const isOff = (page: Page) => add(page)?.getAttribute("aria-disabled") === "true";

/** Waits for the preview to be checked again after a choice. */
const checked = (page: Page, added: string) =>
  until(() => {
    expect(counts(page)[0]).toBe(added);
    expect(isOff(page)).toBe(added === "0");
  });

describe("the preview of a program's file", () => {
  it("ends with cancel and the press that stores, side by side", async () => {
    const page = await checking([row(1, "15")]);
    const foot = add(page)?.closest(".sh-btn-set");
    const buttons = [...(foot?.querySelectorAll(".sh-btn") ?? [])];
    expect(buttons.map((button) => button.getAttribute("data-sh-variant"))).toEqual([
      "secondary",
      "primary",
    ]);
    expect(buttons[0]?.textContent).toBe("Cancel");
    expect(buttons.map((button) => button.getAttribute("aria-disabled"))).toEqual([null, null]);
    await page.unmount();
  });

  it("says what goes in, what is here, what is in doubt and what stays out, storing nothing", async () => {
    const recorded = played(1, "2026-12-15T20:00", 60);
    const file = [
      row(1, "15", 62),
      row(1, "10"),
      row(2, "11", 90),
      row(2, "12", 15 * 60),
      row(3, "13", 27 * 60),
      row(3, "14", 0),
      { game: 1, began: "2024-01-02T20:00:00", minutes: 30 },
    ];
    const page = await checking(file, { before: { sessions: [recorded] } });
    expect(page.texts(".sh-section__note")[0]).toMatch(
      /^a\.json · Dec 10\s–\s15, 2026 · nothing has been added yet$/u,
    );
    expect(counts(page)).toEqual(["3", "0", "2", "2"]);
    expect(page.texts(".sh-metric__detail")).toEqual([
      "17 h 30 min in 2 games",
      "Stay out",
      "See why below",
    ]);
    expect(rows(page, "To look at")).toEqual([
      {
        label: "1 may be play you already have",
        detail: "Same game and time as sessions here. What was recorded here stays.",
      },
      {
        label: "1 lasted more than a day",
        detail: "27 h 00 min in all, probably with the device asleep for part of it. Stays out.",
      },
    ]);
    expect(rows(page, "By game")).toEqual([
      { label: "Game 2", detail: "16 h 30 min", value: "+2" },
      { label: "Game 1", detail: "1 h 00 min · 1 in doubt", value: "+1" },
    ]);
    expect(rows(page, "Left out")).toEqual([
      { label: "Could not be read", value: "1" },
      { label: "Older than what you keep", detail: "30 min", value: "1" },
    ]);
    expect(add(page)?.textContent).toBe("Add 3 sessions");
    expect(held(page)).toHaveLength(1);
    expect(await page.engine.restorePoints()).toEqual([]);
    await page.unmount();
  });

  it("opens on its first number, and B goes back to the row the file came from", async () => {
    const page = await checking([row(1, "10")]);
    expect(focused()).toContain("Will be added");
    await back();
    expect(focused()).toContain("Choose a file");
    expect(page.goBack).not.toHaveBeenCalled();
    await back();
    expect(page.goBack).toHaveBeenCalledTimes(1);
    await page.unmount();
  });

  it("offers nothing to add where all is here, or the file is empty", async () => {
    const page = await checking([row(1, "10")]);
    await store(page);
    await page.press(".sh-row", "Import another file");
    await pick(page, FIRST, "a.json");
    await step(page, "Check");
    expect(counts(page)).toEqual(["0", "1", "0", "0"]);
    expect(page.texts(".sh-banner__title")).toEqual(["Everything in this file is already here"]);
    expect(isOff(page)).toBe(true);
    await page.unmount();
    const empty = await checking([]);
    expect(empty.texts(".sh-banner__title")).toEqual(["This file has no play in it"]);
    expect(isOff(empty)).toBe(true);
    await empty.unmount();
  });

  it("shows the first dozen games, and the rest when asked", async () => {
    const page = await checking(
      Array.from({ length: 14 }, (_, i) => row(i + 1, String(i + 1).padStart(2, "0"))),
    );
    expect(rows(page, "By game")).toHaveLength(12);
    await page.press(".sh-btn", "Show 2 more games");
    expect(rows(page, "By game")).toHaveLength(14);
    await page.unmount();
  });

  it("says before the button that an edition with no restore points cannot undo it", async () => {
    const page = await checking([row(1, "10")], { before: { restorePoints: null } });
    expect(page.texts(".sh-section__note").at(-1)).toBe(
      "This import can't be undone: no restore points are kept here.",
    );
    await page.unmount();
  });
});

describe("what the user is told of a file", () => {
  it("is what its program has and an import does not take", async () => {
    const many = [1, 2, 3, 4, 5, 6, 7].map((game) => row(game, `0${game}`));
    const rule = (game: number, status: string) => ({ game_id: String(game), status });
    const page = await checking(many, {
      more: {
        tracking_status: many.map(({ game }) => rule(game, game === 7 ? "hidden" : "pause")),
        associations: [{ parent_game_id: "1", child_game_id: "2" }],
        games: [{ game_id: "1", name: "Game 1", finished: true }],
      },
    });
    expect(rows(page, "Good to know")).toEqual([
      { label: "2 grouped games count on their own here", detail: "Game 1 and Game 2" },
      {
        label: "The rules of 7 games are not imported",
        detail: "Game 1, Game 2, Game 3, Game 4, Game 5 and 2 more",
      },
      { label: "1 game marked as finished comes in without the mark", detail: "Game 1" },
      { label: `1 game hidden in ${FIRST} will show here`, detail: "Game 7" },
    ]);
    await page.unmount();
  });

  it("is that the play is of another account, never seen here", async () => {
    const page = await checking([row(1, "10")], {
      before: { sessions: [played(2, "2026-12-15T20:00", 60)], account: ACCOUNT },
      device: { accounts: { "76561190000000042": "f".repeat(32) } },
    });
    expect(rows(page, "Good to know").map(({ label }) => label)).toEqual([
      "This play is of another account",
      "This account has no play here yet",
    ]);
    await page.unmount();
  });

  it("is which clock local times are read by", async () => {
    const page = await importing({
      programs: { "a.db": tables([row(1, "10")]) },
      deviceZone: "America/Sao_Paulo",
    });
    await pick(page, SECOND, "a.db");
    await step(page, "Check");
    expect(rows(page, "Good to know")).toEqual([
      {
        label: "1 session has no time zone in the file",
        detail:
          "Read by Brasilia Standard Time (Sao Paulo). Play from a trip may show at another time.",
      },
    ]);
    await page.unmount();
  });

  it("is that no local time comes in while the zone of the imports cannot be told", async () => {
    const page = await importing({ programs: { "a.db": tables([row(1, "10")]) }, keptZone: null });
    await pick(page, SECOND, "a.db");
    await step(page, "Check");
    expect(counts(page)).toEqual(["0", "0", "0", "1"]);
    expect(rows(page, "Left out")).toEqual([
      {
        label: "With no time zone to read them in",
        detail: "The one your imports use could not be read now. Try again later.",
        value: "1",
      },
    ]);
    expect(isOff(page)).toBe(true);
    await page.unmount();
  });
});

describe("a file read by a clock the device is no longer on", () => {
  const apart = () =>
    importing({ programs: { "a.db": tables([row(1, "10")]) }, keptZone: "Asia/Tokyo" });

  it("is asked about before its preview, and goes on by the first import's", async () => {
    const page = await apart();
    await pick(page, SECOND, "a.db");
    await until(() => expect(page.texts(".sh-banner__title")).toHaveLength(1));
    expect(page.texts(".sh-banner__title")[0]).toBe(
      "These times will be read by Japan Standard Time (Tokyo)",
    );
    expect(page.texts(".sh-banner__body")[0]).toMatch(/this device is now on GMT|Coordinated/);
    await page.press(".sh-btn", "Go on");
    await step(page, "Check");
    await store(page);
    expect(held(page)[0]?.start).toBe(Date.parse("2026-12-10T11:00:00Z"));
    await page.unmount();
  });

  it("is left when the user says not to import it", async () => {
    const page = await apart();
    await pick(page, SECOND, "a.db");
    await until(() => expect(page.texts(".sh-banner__title")).toHaveLength(1));
    await page.press(".sh-btn", "Don't import");
    expect(page.texts(".sh-section__title")).toContain(SECOND);
    await page.unmount();
  });

  it("is not asked about when it has no local time", async () => {
    const page = await importing({
      programs: { "a.json": exported([row(1, "10")]) },
      keptZone: "Asia/Tokyo",
    });
    await pick(page, FIRST, "a.json");
    await step(page, "Check");
    await page.unmount();
  });
});

describe("a game the file has no name for", () => {
  it("goes by the library's name, in the list and in the notes, and never by its number", async () => {
    const page = await checking(
      [row(910, "10", 60, { name: "" }), row(920, "11", 60, { name: "" })],
      {
        props: { names: (appId) => (appId === 910 ? "Moss Valley" : undefined) },
        more: {
          tracking_status: ["910", "920"].map((game_id) => ({ game_id, status: "pause" })),
        },
      },
    );
    expect(rows(page, "By game").map(({ label }) => label)).toEqual([
      "Moss Valley",
      "Game with no name",
    ]);
    expect(rows(page, "Good to know")[0]?.detail).toBe("Moss Valley and Game with no name");
    expect(page.c.querySelector(".sh-page__body")?.textContent).not.toMatch(/9[12]0/);
    await page.unmount();
  });

  it("keeps a name that is itself a number", async () => {
    const page = await checking([row(910, "10", 60, { name: "1942" })], {
      more: { tracking_status: [{ game_id: "910", status: "pause" }] },
    });
    expect(rows(page, "Good to know")[0]?.detail).toBe("1942");
    await page.unmount();
  });
});

describe("the choices of a preview", () => {
  it("say whose play it is when the file does not", async () => {
    const other = played(2, "2026-12-15T20:00", 60, { account: "b".repeat(32) });
    const page = await checking([row(1, "10")], {
      before: { sessions: [other] },
      more: { steam_id: undefined },
    });
    expect(rows(page, "To look at")[0]).toMatchObject({
      label: "Whose play is this?",
      detail: "The file does not say the account",
    });
    await page.press("[aria-haspopup=listbox]", "Whose play is this?");
    expect(page.texts("[role=option] .sh-choice__label")).toEqual([
      "This account",
      "Another account 1",
      "No account",
    ]);
    await page.press("[role=option]", "No account");
    await checked(page, "1");
    await store(page);
    expect(held(page).find(({ appId }) => appId === 1)?.account).toBeUndefined();
    await page.unmount();
  });

  it("give a file that names no account to the one signed in", async () => {
    const page = await checking([row(1, "10")], { more: { steam_id: undefined } });
    await store(page);
    expect(held(page)[0]?.account).toBe(ACCOUNT);
    await page.unmount();
  });

  it("bring or leave out each total with no date, which stays on show", async () => {
    const page = await checking([
      row(1, "10"),
      row(1, "11", 61 * 60 + 20, { fix: true }),
      row(4, "11", -130, { fix: true }),
    ]);
    const totals = () =>
      page.all("[role=switch]").map((el) => [el.textContent, el.getAttribute("aria-checked")]);
    expect(totals()).toEqual([
      ["Game 161 h 20 min", "true"],
      ["Game 4−2 h 10 min · the file takes time back", "true"],
    ]);
    await page.press("[role=switch]", "Game 4");
    await until(() => expect(totals()[1]?.[1]).toBe("false"));
    await checked(page, "1");
    expect(totals()).toHaveLength(2);
    await page.press("[role=switch]", "Game 4");
    await page.press("[role=switch]", "Game 1");
    await checked(page, "1");
    expect(totals().map(([, on]) => on)).toEqual(["false", "true"]);
    await store(page);
    expect(page.engine.historyView()?.view.earlier?.map((t) => t.appId)).toEqual([4]);
    await page.unmount();
  });

  /** The totals on show as going in, and the ones the history then gets. */
  const broughtTotals = async (page: Page) => {
    const on = page.all("[role=switch][aria-checked=true]").map((el) => el.textContent);
    await store(page);
    const held = page.engine.historyView()?.view.earlier ?? [];
    return { on, held: held.map(({ appId, activeMs }) => [appId, activeMs / MINUTE]) };
  };

  const MOSS = 3_000_000_101;
  const link = async (page: Page, game: string, target: string) => {
    await pressIn(page, "To look at", "linked");
    await page.press(".sh-modal [aria-haspopup=listbox]", game);
    await page.press("[role=option]", target);
    await page.press(".sh-modal .sh-btn", "Done");
  };
  const linkedTotal = () =>
    checking([row(MOSS, "10", 90, { fix: true, name: "Moss" }), row(1, "11")], {
      before: {
        sessions: [played(7, "2026-12-01T20:00", 30), played(8, "2026-12-02T20:00", 30)],
      },
      device: { links: { "source-1": { [MOSS]: 7 } } },
    });

  it("move a total with its game when it is linked to another one", async () => {
    const page = await linkedTotal();
    await link(page, "Moss", "Game 8");
    await until(() => expect(isOff(page)).toBe(false));
    expect(rows(page, "Earlier time")).toHaveLength(1);
    const { on, held } = await broughtTotals(page);
    expect(on).toHaveLength(1);
    expect(held).toEqual([[8, 90]]);
    await page.unmount();
  });

  it("take a total off with the link of its game", async () => {
    const page = await linkedTotal();
    await link(page, "Moss", "Leave out");
    await until(() => expect(rows(page, "Earlier time")).toEqual([]));
    await until(() => expect(isOff(page)).toBe(false));
    expect(await broughtTotals(page)).toEqual({ on: [], held: [] });
    await page.unmount();
  });

  it("forget a total switched off once its game is linked elsewhere and back", async () => {
    const page = await linkedTotal();
    const settled = () => until(() => expect(isOff(page)).toBe(false));
    await page.press("[role=switch]", "Moss");
    await settled();
    expect(rows(page, "Earlier time")).toHaveLength(1);
    await link(page, "Moss", "Game 8");
    await settled();
    await link(page, "Moss", "Game 7");
    await settled();
    const { on, held } = await broughtTotals(page);
    expect(on).toHaveLength(1);
    expect(held).toEqual([[7, 90]]);
    await page.unmount();
  });

  it("start with a total another program may have given left out", async () => {
    const earlier = { appId: 1, account: ACCOUNT, origin: "source-2", activeMs: 3_600_000, at: 5 };
    const page = await checking([row(1, "11", 90, { fix: true })], {
      before: { sessions: [played(1, "2026-12-01T20:00", 30)], more: { earlier: [earlier] } },
    });
    expect(rows(page, "Earlier time")[0]?.detail).toBe(
      "1 h 30 min · another program already gave this game 1 h 00 min, maybe the same time",
    );
    expect(page.all("[role=switch]")[0]?.getAttribute("aria-checked")).toBe("false");
    expect(isOff(page)).toBe(true);
    await page.press("[role=switch]", "Game 1");
    await until(() => expect(isOff(page)).toBe(false));
    expect(add(page)?.textContent).toBe("Import");
    await page.unmount();
  });

  it("start with a total the program gave another game before left out", async () => {
    const LINKED = 3_000_000_500;
    const earlier = { appId: 7, account: ACCOUNT, origin: "source-1", activeMs: 3_600_000, at: 5 };
    const page = await checking([row(3_000_000_101, "11", 60, { fix: true, name: "Moss" })], {
      before: { sessions: [played(7, "2026-12-01T20:00", 30)], more: { earlier: [earlier] } },
      device: {
        shortcuts: [{ appId: LINKED, name: "Moss" }],
        links: { "source-1": { "3000000101": LINKED } },
      },
    });
    expect(rows(page, "Earlier time")[0]?.detail).toBe(
      `1 h 00 min · ${FIRST} gave this time to another game before, maybe the same time`,
    );
    expect(isOff(page)).toBe(true);
    await page.unmount();
  });

  it("link the games nobody knows to one of this device", async () => {
    const page = await checking(
      [
        row(3_000_000_101, "10", 60, { name: "Moss Valley" }),
        row(3_000_000_102, "11", 60, { name: "" }),
      ],
      {
        before: { sessions: [played(7, "2026-12-01T20:00", 30)] },
        device: { shortcuts: [{ appId: 3_000_000_500, name: "Moss Valley" }] },
      },
    );
    expect(rows(page, "To look at")).toEqual([
      {
        label: "2 games not found in your library",
        detail: "2 entries wait until you say which game each one is",
      },
    ]);
    await pressIn(page, "To look at", "2 games not found");
    expect(page.texts(".sh-modal .sh-row__label")).toEqual(["Moss Valley", "Game with no name"]);
    await page.press(".sh-modal [aria-haspopup=listbox]", "Moss Valley");
    expect(page.texts("[role=option] .sh-choice__label")).toEqual([
      "Leave out",
      "Moss Valley",
      "Game 7",
    ]);
    await page.press("[role=option]", "Moss Valley");
    await page.press(".sh-modal .sh-btn", "Done");
    await checked(page, "1");
    expect(rows(page, "To look at")[0]?.label).toBe("1 game not found in your library");
    await pressIn(page, "To look at", "1 game not found");
    await page.press(".sh-modal [aria-haspopup=listbox]", "Game with no name");
    await page.press("[role=option]", "Game 7");
    await page.press(".sh-modal .sh-btn", "Done");
    await checked(page, "2");
    expect(rows(page, "To look at")).toEqual([
      { label: "2 games linked", detail: "You said which game each one is" },
    ]);
    await store(page);
    expect(held(page).map(({ appId }) => appId)).toEqual([7, 3_000_000_500, 7]);
    await page.unmount();
  });

  it("start with the links of an earlier import, to games this device still has", async () => {
    const device = {
      shortcuts: [{ appId: 3_000_000_500, name: "Moss Valley" }],
      links: { "source-1": { "3000000101": 3_000_000_500, "3000000102": 3_000_000_999 } },
    };
    const page = await checking([row(3_000_000_101, "10"), row(3_000_000_102, "11")], { device });
    expect(counts(page)[0]).toBe("1");
    expect(rows(page, "To look at")[0]?.label).toBe("1 game not found in your library");
    await pressIn(page, "To look at", "1 game not found");
    expect(page.texts(".sh-modal .sh-pill")).toEqual(["Moss Valley", "Leave out"]);
    await page.press(".sh-modal .sh-btn", "Cancel");
    await store(page);
    // The game of the second is not here now; its link stays for when it is.
    expect(await page.playFiles.links?.(HISTORY_IMPORTERS[0])).toEqual(device.links["source-1"]);
    await page.unmount();
  });

  it("keep the links of other files, less the one taken back in this one", async () => {
    const links = { "source-1": { "3000000101": 7, "3000000102": 7, "3000000103": 7 } };
    const page = await checking(
      [row(3_000_000_101, "10", 60, { name: "Moss" }), row(3_000_000_102, "11")],
      { before: { sessions: [played(7, "2026-12-01T20:00", 30)] }, device: { links } },
    );
    await link(page, "Moss", "Leave out");
    await checked(page, "1");
    await store(page);
    expect(await page.playFiles.links?.(HISTORY_IMPORTERS[0])).toEqual({
      "3000000102": 7,
      "3000000103": 7,
    });
    await page.unmount();
  });

  it("are left as they were by a dialog that is cancelled", async () => {
    const page = await checking([row(3_000_000_101, "10"), row(1, "11")]);
    await pressIn(page, "To look at", "1 game not found");
    await back();
    expect(page.all(".sh-modal")).toEqual([]);
    expect(focused()).toContain("1 game not found");
    await pressIn(page, "To look at", "1 game not found");
    await page.press(".sh-modal .sh-btn", "Cancel");
    expect(counts(page)[0]).toBe("1");
    await page.unmount();
  });
});

describe("a game linked otherwise than at the last import", () => {
  const [MOSS, ROAD] = [3_000_000_500, 3_000_000_501];
  const shortcuts = [
    { appId: MOSS, name: "Moss Valley" },
    { appId: ROAD, name: "Lantern Road" },
  ];
  const KEY = "3000000101";
  const file = [row(Number(KEY), "10", 60, { name: "Moss", id: "1".repeat(32) })];
  const edited = [{ ...file[0], id: "2".repeat(32), minutes: 61 }];

  it("shows under which game the play here is", async () => {
    const page = await checking(file, {
      device: { shortcuts, links: { "source-1": { [KEY]: MOSS } } },
      more: { exported_at: "2026-12-20T00:00:00Z" },
    });
    await store(page);
    vi.spyOn(page.playFiles, "readChosen").mockResolvedValue({ ok: true, text: exported(edited) });
    await page.playFiles.keepLinks?.(HISTORY_IMPORTERS[0], { [KEY]: ROAD });
    await page.press(".sh-row", "Import another file");
    await pick(page, FIRST, "a.json");
    await step(page, "Check");
    expect(counts(page)).toEqual(["0", "0", "1", "0"]);
    await pressIn(page, "To look at", "1 may have been changed");
    const box = page.all(".sh-modal [role=checkbox]")[0];
    expect(box?.querySelector(".sh-row__label")?.textContent).toBe("Moss · Thu, Dec 10");
    expect(box?.querySelector(".sh-row__desc")?.innerHTML).toMatch(
      /^In the file: .*, 1 h 01 min<br>Here: Thu, Dec 10, .*, 1 h 00 min, under Moss$/,
    );
    await page.unmount();
  });
});

describe("a session changed in its program since the last import", () => {
  const first = [
    row(1, "10", 60, { id: "1".repeat(32) }),
    row(1, "12", 45, { id: "2".repeat(32) }),
  ];
  const later = [
    first[0],
    { ...row(1, "12", 50), id: "3".repeat(32), began: "2026-12-12T22:00:00" },
  ];

  const twice = async (second: readonly Row[], more: Record<string, unknown> = {}) => {
    const page = await checking(first, { more: { exported_at: "2026-12-20T00:00:00Z" } });
    await store(page);
    vi.spyOn(page.playFiles, "readChosen").mockResolvedValue({
      ok: true,
      text: exported(second, more),
    });
    await page.press(".sh-row", "Import another file");
    await pick(page, FIRST, "a.json");
    await step(page, "Check");
    return page;
  };

  it("shows both sides, starts unmarked and goes in only when marked", async () => {
    const page = await twice(later);
    expect(counts(page)).toEqual(["0", "1", "1", "0"]);
    expect(page.texts(".sh-metric__detail")).toContain("Stay out until you choose");
    expect(rows(page, "To look at")[0]).toEqual({
      label: "1 session you imported is no longer in the file",
      detail: "45 min of Game 1 stay here as they came.",
    });
    await pressIn(page, "To look at", `1 may have been changed in ${FIRST}`);
    const box = page.all(".sh-modal [role=checkbox]")[0];
    expect(box?.getAttribute("aria-checked")).toBe("false");
    expect(box?.querySelector(".sh-row__label")?.textContent).toBe("Game 1 · Sat, Dec 12");
    expect(box?.querySelector(".sh-row__desc")?.innerHTML).toBe(
      "In the file: 10:00 PM to 10:50 PM, 50 min<br>Here: Sat, Dec 12, 8:00 PM to 8:45 PM, 45 min",
    );
    await page.press(".sh-modal [role=checkbox]", "Game 1");
    await page.press(".sh-modal .sh-btn", "Mark none");
    expect(page.all(".sh-modal [role=checkbox]")[0]?.getAttribute("aria-checked")).toBe("false");
    await page.press(".sh-modal [role=checkbox]", "Game 1");
    await page.press(".sh-modal .sh-btn", "Done");
    await checked(page, "1");
    await store(page);
    expect(held(page)).toHaveLength(3);
    await page.unmount();
  });

  it("has no box to mark when it crosses the one here", async () => {
    const page = await twice([{ ...first[0], id: "4".repeat(32), minutes: 50 }, { ...later[1] }]);
    await pressIn(page, "To look at", `1 may have been changed in ${FIRST}`);
    const [crossing, other] = page.all(".sh-modal [role=checkbox]");
    expect(crossing?.textContent).toContain("The two cross, so this one stays out");
    expect(crossing?.getAttribute("aria-disabled")).toBe("true");
    expect(other?.getAttribute("aria-disabled")).toBeNull();
    await page.unmount();
  });

  it("says what may count twice before anything else, while play goes in", async () => {
    const page = await twice([...later, row(2, "18")]);
    expect(rows(page, "To look at")[0]?.detail).toBe(
      `45 min of Game 1 stay here as they came. If you edited one in ${FIRST}, or linked its game to another one here, it may be among the ones that go in now and would count twice.`,
    );
    await page.unmount();
  });

  it("is told of when the file is older than the last one", async () => {
    const page = await twice(first, { exported_at: "2026-12-11T00:00:00Z" });
    expect(rows(page, "Good to know")).toEqual([
      {
        label: "This file is older than the last one you imported",
        detail: `1 imported session is newer than it. What was changed or deleted in ${FIRST} since then comes back.`,
      },
    ]);
    await page.unmount();
  });
});
