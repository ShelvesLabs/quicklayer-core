import { describe, expect, it } from "vitest";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { dayPlay } from "../../src/stats/day";
import { localDay, periodOf } from "../../src/stats/periods";
import { earlierTime, type PlayHistory } from "../../src/stats/plays";
import { periodReport } from "../../src/stats/report";
import { type GameList, listGames, type PlayScope, scopedHistory } from "../../src/stats/scope";
import { at, calendarIn, DEVICE, foldedBefore, OTHER, session } from "./plays";

const NOW = at("2026-12-23T14:00:00Z");
const utc = calendarIn("UTC", NOW);
const [ALICE, BOB] = ["1".repeat(32), "2".repeat(32)];

const view: PlayHistory = foldedBefore(
  [
    session(4, NOW - 6 * DAY, 25, { account: ALICE, name: "Night Courier" }),
    session(1, NOW - 3 * DAY, 120, { account: ALICE, name: "Moss Valley" }),
    session(2, NOW - 3 * DAY + HOUR, 60, { account: BOB, name: "Café Élan" }),
    session(1, NOW - 2 * DAY, 30, { account: ALICE, name: "Moss Valley", device: OTHER }),
    session(3, NOW - DAY, 10),
  ],
  NOW - 5 * DAY,
  0,
);

const reportOf = (scope?: PlayScope) =>
  periodReport({ ...view, calendar: utc, period: periodOf({ lastDays: 7 }, utc), scope });

describe("the scope of a report", () => {
  it.each<[string, PlayScope, number, number[]]>([
    ["an account", { account: ALICE }, 175, [1, 4]],
    ["no known account", { account: null }, 10, [3]],
    ["this device", { device: DEVICE }, 155, [1, 2, 4, 3]],
    ["another device", { device: OTHER }, 30, [1]],
    ["a set of games", { games: new Set([2, 3]) }, 70, [2, 3]],
    ["all of them", { account: ALICE, device: DEVICE, games: new Set([1]) }, 120, [1]],
  ])("counts only %s", (_, scope, minutes, games) => {
    const report = reportOf(scope);
    expect(report.totals?.activeMs).toBe(minutes * MINUTE);
    expect(report.games.map((g) => g.appId)).toEqual(games);
  });

  it("does not change what the history covers", () => {
    const { coverage } = reportOf();
    expect(reportOf({ account: BOB }).coverage).toEqual(coverage);
    // Bob's first play came later; the days before it are covered and empty.
    expect(reportOf({ account: BOB }).days.map((d) => d.sessions)).toEqual([0, 0, 0, 1, 0, 0, 0]);
  });

  it("narrows a history alike for a day and for the earlier time", () => {
    const total = { origin: "elsewhere", activeMs: HOUR, at: 1 };
    const earlier = [
      { ...total, appId: 1, account: ALICE },
      { ...total, appId: 2, account: BOB },
    ];
    const day = localDay(NOW - 3 * DAY, utc);
    const only = (scope: PlayScope) => scopedHistory({ ...view, earlier }, scope);
    const shown = dayPlay(only({ account: BOB }), day, utc);
    expect(shown.sessions.map((s) => s.session.appId)).toEqual([2]);
    expect(shown.lanes).toBe(1);
    expect(earlierTime(only({ account: ALICE }))).toEqual([earlier[0]]);
    expect(earlierTime(only({ device: DEVICE }))).toEqual([]);
  });
});

describe("the list of a report's games", () => {
  const { games } = reportOf();
  const listed = (list: GameList) => listGames(games, list).map((g) => g.appId);

  it("finds a name whatever its case and accents", () => {
    expect(listed({ name: " cafe elan " })).toEqual([2]);
    expect(listed({ name: "e" })).toEqual([1, 2, 4]);
    expect(listed({ name: "" })).toEqual([1, 2, 4, 3]);
  });

  it("leaves out what was played less than asked", () => {
    expect(listed({ minMs: 25 * MINUTE })).toEqual([1, 2, 4]);
  });

  it("orders by time, last play, sessions or name", () => {
    expect(listed({ order: "time" })).toEqual([1, 2, 4, 3]);
    expect(listed({ order: "recent" })).toEqual([3, 1, 2, 4]);
    expect(listed({ order: "sessions" })[0]).toBe(1);
    // A game with no name goes last.
    expect(listed({ order: "name" })).toEqual([2, 1, 4, 3]);
  });

  it("changes no line, no share and no total", () => {
    const report = reportOf();
    const before = structuredClone(report);
    const [line] = listGames(report.games, { name: "cafe", order: "name" });
    expect(line).toBe(report.games[1]);
    expect(report).toEqual(before);
  });
});
