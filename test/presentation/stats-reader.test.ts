import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type StatsScope, statsReader } from "../../src/presentation/stats-reader";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { localDay } from "../../src/stats/periods";
import { gameDetail, summarize } from "../../src/stats/summary";
import { at, foldedBefore, history, OTHER, randomSessions, session } from "../stats/plays";

const NOW = at("2026-12-23T21:40:00Z");

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

describe("the page's reading", () => {
  const view = foldedBefore(randomSessions(11, 400, 200, NOW), NOW - 60 * DAY, 0);
  const reader = statsReader(view, NOW);

  it.each([
    [1, "today"],
    [7, "week"],
    [30, "month"],
    [90, "quarter"],
  ] as const)("counts over the last %i days what a summary counts", (lastDays, period) => {
    const input = { ...view, now: NOW, tzOffsetMin: 0, period };
    const summary = summarize(input);
    const { totals, games } = reader.period({ lastDays }, {}).report;
    expect(totals).toMatchObject({ activeMs: summary.activeMs, sessions: summary.sessions });
    expect(games.map((game) => [game.appId, game.activeMs])).toEqual(
      summary.games.map((game) => [game.appId, game.activeMs]),
    );
    const detail = gameDetail(input, 1);
    const { sessions, daily, game } = reader.game(1, { lastDays }, {});
    expect(sessions).toEqual(detail.sessions);
    expect(daily).toEqual(detail.daily);
    expect(game?.activeMs).toBe(detail.game?.activeMs);
  });

  it("is made once for each period and filter", () => {
    const week = reader.period({ unit: "week" }, {});
    expect(reader.period({ unit: "week" }, {})).toBe(week);
    expect(reader.period({ unit: "week" }, { device: OTHER })).not.toBe(week);
    expect(reader.period({ unit: "week" }, { group: "a", games: new Set([1]) })).not.toBe(
      reader.period({ unit: "week" }, { group: "b", games: new Set([2]) }),
    );
  });

  it("tells play with no known account from every account's", () => {
    const own = "a".repeat(32);
    const start = at("2026-12-23T10:00:00Z");
    const two = statsReader(
      history([session(1, start, 30, { account: own }), session(2, start, 30)]),
      NOW,
    );
    const games = (account?: string | null) =>
      two.period({ unit: "day" }, { account }).report.games.map((game) => game.appId);
    expect([games(), games(null), games(own)].map((ids) => ids.sort())).toEqual([[1, 2], [2], [1]]);
  });

  it("counts one game's detail whole under a set of games that leaves it out", () => {
    const start = at("2026-12-23T10:00:00Z");
    const plays = [session(1, start, 45), session(1, start + 2 * HOUR, 60), session(2, start, 30)];
    const others = { group: "others", games: new Set([2]) };
    const { game, sessions } = statsReader(history(plays), NOW).game(1, { unit: "day" }, others);
    expect(game).toMatchObject({ activeMs: 105 * MINUTE, sessions: 2 });
    expect(sessions.map(({ activeMs }) => activeMs)).toEqual([60 * MINUTE, 45 * MINUTE]);
  });

  it("knows nothing of a period before the device's or the account's first play", () => {
    const own = "a".repeat(32);
    const plays = [
      session(1, at("2026-11-03T10:00:00Z"), 30),
      session(2, at("2026-12-22T10:00:00Z"), 30, { device: OTHER, account: own }),
    ];
    const reader = statsReader(history(plays), NOW);
    const first = localDay(at("2026-11-02T00:00:00Z"), reader.calendar);
    const read = (scope: StatsScope) => reader.period({ from: first, to: first + 6 }, scope).report;
    expect(read({}).totals?.activeMs).toBe(30 * MINUTE);
    expect([read({ device: OTHER }), read({ account: own })].map(({ totals }) => totals)).toEqual([
      null,
      null,
    ]);
    expect(read({ device: OTHER }).coverage).toMatchObject({
      status: "unknown",
      since: at("2026-12-22T00:00:00Z"),
    });
  });
});
