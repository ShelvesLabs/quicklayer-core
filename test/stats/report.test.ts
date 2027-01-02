import type { HistoryMetric, HistoryValue, RankEntry } from "@deck-shelves/api";
import { describe, expect, it } from "vitest";
import {
  HISTORY_METRICS,
  historyProvider,
  type ProviderView,
} from "../../src/deck-shelves/history";
import { buildSessions, type Session } from "../../src/sessions/sessions";
import { DAY, dayIndex, HOUR, MINUTE } from "../../src/shared/time";
import { type Calendar, type PeriodSpan, periodOf, previousPeriod } from "../../src/stats/periods";
import { earlierTime, type PlayHistory } from "../../src/stats/plays";
import { type PeriodReport, periodReport, reportChange } from "../../src/stats/report";
import { type StatsPeriod, summarize } from "../../src/stats/summary";
import { SCENARIOS } from "../../src/testing/scenarios";
import { played } from "../deck-shelves/week";
import { SEEDS, stream, T0 } from "../helpers";
import {
  at,
  calendarIn,
  DEVICE,
  foldedBefore,
  history,
  OTHER,
  randomSessions,
  session,
} from "./plays";

const reportOf = (from: PlayHistory, span: PeriodSpan, calendar: Calendar) =>
  periodReport({ ...from, calendar, period: periodOf(span, calendar) });

const LAST: Readonly<Record<StatsPeriod, number>> = { today: 1, week: 7, month: 30, quarter: 90 };

/** The summary's numbers, read from the report of the same days. */
function asSummary({ totals, games, whole }: PeriodReport) {
  return {
    sessions: totals?.sessions ?? 0,
    activeMs: totals?.activeMs ?? 0,
    overlapMs: totals?.sharedMs ?? 0,
    uncertainMs: whole?.uncertainMs ?? 0,
    quality: totals?.estimated ? "estimated" : "exact",
    games: games.map((g) => [g.appId, g.name, g.sessions, g.activeMs, g.days, g.lastPlayed]),
  };
}

function expectSummary(view: PlayHistory, now: number, tzOffsetMin: number): void {
  const calendar = { now, tzOffsetMin: () => tzOffsetMin };
  for (const [period, lastDays] of Object.entries(LAST) as [StatsPeriod, number][]) {
    const { sessions, activeMs, overlapMs, uncertainMs, quality, games } = summarize({
      ...view,
      now,
      tzOffsetMin,
      period,
    });
    expect(asSummary(reportOf(view, { lastDays }, calendar))).toEqual({
      sessions,
      activeMs,
      overlapMs,
      uncertainMs,
      quality,
      games: games.map((g) => [g.appId, g.name, g.sessions, g.activeMs, g.days, g.lastPlayed]),
    });
  }
}

const OFFSETS = [0, 180, -330, -720];

describe("a report beside the summary of the same days", () => {
  it.each(Object.keys(SCENARIOS))("counts the scenario %s alike", async (id) => {
    const { engine } = await played(SCENARIOS[id]);
    const read = engine.historyView();
    if (!read) throw new Error("no history");
    for (const offset of OFFSETS) expectSummary(read.view, read.now, offset);
    await engine.dispose();
  });

  it.each(SEEDS)("counts the random stream %i alike", (seed) => {
    const { events, now, lastRun } = stream(seed, false);
    const { sessions, open } = buildSessions(events, now, {}, lastRun);
    const offset = OFFSETS[seed % OFFSETS.length];
    const folded = foldedBefore(sessions, now - 4 * DAY, offset);
    expectSummary({ ...folded, open }, now, offset);
  });
});

/** The history as the Deck Shelves provider reads it from an engine. */
const engineOver = (view: PlayHistory, now: number) =>
  ({
    state: { get: () => ({ revision: 1, account: null, retentionDays: 730, historyDays: 730 }) },
    historyView: () => ({ now, view }),
  }) as unknown as ProviderView;

/** The metrics a report also tells; the longest session and the months it does not. */
const ids = HISTORY_METRICS.map((m: HistoryMetric) => m.id).filter(
  (id) => !["quicklayer.longestSession", "quicklayer.monthlyTime"].includes(id),
);

async function provided(view: PlayHistory, now: number, timeZone: string, report: PeriodReport) {
  const { from, to } = report.period;
  const query = { from, to, timeZone, metrics: ids, scope: "device" as const };
  const answers = await historyProvider(engineOver(view, now)).resolve(
    query,
    new AbortController().signal,
  );
  return Object.fromEntries(answers.map((a) => [a.id.replace("quicklayer.", ""), a.value]));
}

/** The provider's answers, read from the report. */
function asProvided({ totals, days, devices, whole, games }: PeriodReport) {
  const top: RankEntry[] = [...games]
    .sort((a, b) => b.activeMs - a.activeMs || a.appId - b.appId)
    .map((g, i) => ({
      entity: String(g.appId),
      value: Math.round(g.activeMs / MINUTE),
      position: i + 1,
    }));
  const hourOfDay: HistoryValue | undefined = whole?.hours.map((h, i) => ({
    label: String(i),
    value: h.sessions,
  }));
  return {
    sessions: totals?.sessions,
    activeTime: Math.round((totals?.activeMs ?? 0) / MINUTE),
    activeDays: days.filter((d) => d.sessions > 0).length,
    longestStreak: totals?.longestStreak,
    devices: devices.filter((d) => !d.origin).length,
    hourOfDay,
    topGames: top,
    averageSession: totals?.sessions
      ? Math.round(totals.activeMs / totals.sessions / MINUTE)
      : undefined,
  };
}

describe("a report beside the history provider", () => {
  it.each([
    ["America/New_York", "2026-11-04T15:00:00Z"],
    ["America/New_York", "2026-03-11T15:00:00Z"],
    ["Europe/Lisbon", "2026-10-28T09:00:00Z"],
    ["America/Sao_Paulo", "2018-11-07T12:00:00Z"],
    ["America/Havana", "2026-11-04T12:00:00Z"],
    ["Australia/Lord_Howe", "2026-10-07T12:00:00Z"],
  ])("counts the same over a clock change in %s at %s", async (timeZone, text) => {
    const now = at(text);
    const calendar = calendarIn(timeZone, now);
    const view = foldedBefore(randomSessions(7, 160, 40, now), now - 20 * DAY, 0);
    for (const span of [{ lastDays: 12 }, { unit: "week" }, { unit: "month" }] as const) {
      const report = reportOf(view, span, calendar);
      expect(asProvided(report)).toEqual(await provided(view, now, timeZone, report));
    }
  });
});

const NOW = at("2026-12-23T14:00:00Z");
const utc: Calendar = { now: NOW, tzOffsetMin: () => 0 };
const morning = (day: string) => at(`${day}T10:00:00Z`);

describe("what a report says", () => {
  const view = history([
    session(1, morning("2026-12-01"), 60),
    session(1, morning("2026-12-19"), 60, { activeMs: 40 * MINUTE, idleMs: 20 * MINUTE }),
    session(2, morning("2026-12-20"), 90, { uncertainMs: 5 * MINUTE, interruptions: 2 }),
    session(1, morning("2026-12-20") + 60 * MINUTE, 60, { device: OTHER }),
    session(3, morning("2026-12-22"), 10, { resumed: true }),
  ]);
  const report = reportOf(view, { lastDays: 7 }, utc);

  it("counts shared time once in the total and whole in each game", () => {
    expect(report.totals).toMatchObject({
      activeMs: 170 * MINUTE,
      sharedMs: 30 * MINUTE,
      gamesMs: 200 * MINUTE,
      estimated: true,
    });
    expect(report.games.map((g) => [g.appId, g.activeMs / MINUTE])).toEqual([
      [1, 100],
      [2, 90],
      [3, 10],
    ]);
    const shares = report.games.reduce((n, g) => n + g.share, 0);
    expect(shares * 170).toBeCloseTo(200);
  });

  it("gives the days played, the longest one and the longest run", () => {
    expect(report.totals).toMatchObject({
      sessions: 4,
      activeDays: 3,
      longestStreak: 2,
      averageMs: 50 * MINUTE,
      longestDay: { day: dayIndex(morning("2026-12-20")), activeMs: 120 * MINUTE, games: 2 },
    });
    expect(report.days.map((d) => d.sessions)).toEqual([0, 0, 1, 2, 0, 1, 0]);
    expect(report.weekdays.map((w) => [w.days, w.sessions])).toEqual([
      [1, 2],
      [1, 0],
      [1, 1],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 1],
    ]);
  });

  it("keeps active, idle and estimated time apart", () => {
    expect(report.whole).toMatchObject({
      idleMs: 20 * MINUTE,
      uncertainMs: 5 * MINUTE,
      doubtful: 1,
      medianMs: 50 * MINUTE,
      longest: { appId: 2 },
      interruptions: 2,
      resumed: 1,
      parallel: 2,
    });
  });

  it("spreads a session's time over the hours it crossed", () => {
    const hours = report.whole?.hours ?? [];
    expect([hours[10].sessions, hours[11].sessions]).toEqual([3, 1]);
    // 40 active minutes of an hour, an hour of the ninety minutes and a short session.
    expect(hours[10].activeMs).toBe(110 * MINUTE);
    expect(hours.reduce((n, h) => n + h.activeMs, 0)).toBe(report.totals?.gamesMs);
  });

  it("tells a game's first and last play in the history, not only in the period", () => {
    const [first] = report.games;
    expect(first).toMatchObject({
      firstKept: morning("2026-12-01"),
      lastKept: morning("2026-12-20") + 2 * HOUR,
      days: 2,
      medianMs: 50 * MINUTE,
      longestMs: 60 * MINUTE,
    });
  });

  it("gives each device its own play, and what a source brought", () => {
    const brought = "c".repeat(32);
    const more = { device: brought, origin: "elsewhere" };
    const sessions = [...view.sessions, session(4, morning("2026-12-21"), 5, more)];
    const { devices } = reportOf(history(sessions), { lastDays: 7 }, utc);
    expect(
      devices.map(({ device, own, origin, activeMs }) => [device, own, origin, activeMs / MINUTE]),
    ).toEqual([
      [DEVICE, true, undefined, 140],
      [OTHER, false, undefined, 60],
      [brought, false, "elsewhere", 5],
    ]);
  });

  it("counts a device's shared minutes once, as the totals do", () => {
    const start = morning("2026-12-21");
    const sessions = [session(1, start, 60), session(2, start + 57 * MINUTE, 60)];
    const { devices, totals } = reportOf(history(sessions), { lastDays: 7 }, utc);
    expect(devices[0].activeMs).toBe(117 * MINUTE);
    expect(totals?.activeMs).toBe(117 * MINUTE);
  });

  it("counts every session another one crossed, one inside another included", () => {
    const start = morning("2026-12-21");
    const long = session(1, start, 120);
    const inside = [session(2, start + 10 * MINUTE, 20), session(2, start + 100 * MINUTE, 60)];
    const apart = session(3, start + 160 * MINUTE, 10);
    const { whole } = reportOf(history([long, ...inside, apart]), { lastDays: 7 }, utc);
    expect(whole?.parallel).toBe(3);
  });

  it("puts a daily total on the local day it started, whatever zone it was made in", () => {
    const late = session(1, at("2026-12-20T23:30:00Z"), 30);
    const view = foldedBefore([late], NOW, -180);
    const { days } = reportOf(view, { lastDays: 7 }, utc);
    expect(days.map((d) => d.sessions)).toEqual([1, 0, 0, 0]);
  });

  it("counts the running session", () => {
    const open = [session(9, NOW - HOUR, 60, { endReason: "open" })];
    const today = reportOf({ ...view, open }, { unit: "day" }, utc);
    expect(today.totals).toMatchObject({ sessions: 1, activeMs: HOUR });
  });
});

describe("sessions dated after now", () => {
  const ahead = [NOW + HOUR, NOW + DAY, NOW + 2 * DAY].map((start) => session(1, start, 30));
  const view = history([session(1, morning("2026-12-01"), 60), ...ahead]);

  it("count today and not on days to come, in the totals and the days alike", () => {
    const { totals, days, games, coverage } = reportOf(view, { unit: "month" }, utc);
    expect(totals).toMatchObject({ sessions: 2, activeDays: 2, activeMs: 90 * MINUTE });
    expect(days.reduce((n, d) => n + d.sessions, 0)).toBe(2);
    expect(games[0].sessions).toBe(2);
    expect(coverage.accounts[0].sessions).toBe(2);
    expectSummary(view, NOW, 0);
  });
});

describe("what the history does not hold", () => {
  const old = [
    session(1, morning("2026-12-10"), 60),
    session(1, morning("2026-12-10") + 2 * HOUR, 30),
  ];
  const recent = session(2, morning("2026-12-21"), 45);
  const view = foldedBefore([...old, recent], morning("2026-12-15"), 0);
  const range = (from: string, to: string) => ({
    from: dayIndex(morning(from)),
    to: dayIndex(morning(to)),
  });

  it("says unknown, and no zero, before the history and after now", () => {
    for (const span of [
      range("2026-11-01", "2026-11-30"),
      range("2026-12-08", "2026-12-09"),
      range("2027-01-01", "2027-01-31"),
    ]) {
      const report = reportOf(view, span, utc);
      expect(report.coverage).toMatchObject({ status: "unknown", covered: null });
      expect(report).toMatchObject({
        totals: null,
        whole: null,
        days: [],
        games: [],
        weekdays: [],
      });
    }
    expect(reportOf(history([]), { lastDays: 7 }, utc).coverage).toEqual({
      status: "unknown",
      since: null,
      covered: null,
      accounts: [],
    });
  });

  it("covers a period from the history's first day on", () => {
    const month = reportOf(view, { unit: "month" }, utc);
    const since = at("2026-12-10T00:00:00Z");
    expect(month.coverage).toMatchObject({
      status: "partial",
      since,
      covered: { from: since, to: NOW },
    });
    expect(month.days).toHaveLength(14);
    expect(reportOf(view, { lastDays: 7 }, utc).coverage.status).toBe("known");
  });

  it("leaves out what a daily total cannot tell", () => {
    const { totals, whole, games, days } = reportOf(view, range("2026-12-10", "2026-12-12"), utc);
    expect(totals).toMatchObject({ sessions: 2, folded: 2, activeMs: 90 * MINUTE });
    expect(totals?.averageMs).toBe(45 * MINUTE);
    expect(whole).toBeNull();
    expect(games[0]).toMatchObject({ medianMs: null, longestMs: null, folded: 2 });
    expect(days.map((d) => d.folded)).toEqual([2, 0, 0]);
  });

  it("speaks for the whole sessions alone when some days have only a total", () => {
    const { totals, whole } = reportOf(view, { lastDays: 14 }, utc);
    expect(totals).toMatchObject({ sessions: 3, folded: 2 });
    expect(whole).toMatchObject({ sessions: 1, medianMs: 45 * MINUTE });
  });

  it("says zero for covered days without play", () => {
    const report = reportOf(view, range("2026-12-12", "2026-12-14"), utc);
    expect(report.coverage.status).toBe("known");
    expect(report.totals).toMatchObject({ sessions: 0, activeMs: 0, averageMs: null });
    expect(report.whole).toMatchObject({ sessions: 0, medianMs: null, longest: null });
  });

  it("tells the accounts with nothing in the period", () => {
    const [first, second] = ["1".repeat(32), "2".repeat(32)];
    const accounts = history([
      session(1, morning("2026-12-02"), 30, { account: first }),
      session(1, morning("2026-12-03"), 30),
      session(1, morning("2026-12-21"), 30, { account: second }),
    ]);
    expect(reportOf(accounts, { lastDays: 7 }, utc).coverage.accounts).toEqual([
      { account: first, since: morning("2026-12-02"), sessions: 0 },
      { account: null, since: morning("2026-12-03"), sessions: 0 },
      { account: second, since: morning("2026-12-21"), sessions: 1 },
    ]);
  });
});

describe("the change from the period before", () => {
  const change = (view: PlayHistory, span: PeriodSpan) =>
    reportChange(
      reportOf(view, span, utc),
      periodReport({ ...view, calendar: utc, period: previousPeriod(span, utc) }),
    );
  const week = { unit: "week" } as const;
  const sessions = [
    session(1, morning("2026-12-01"), 5),
    session(1, morning("2026-12-14"), 60),
    // After the point this week has reached.
    session(1, morning("2026-12-18"), 600),
    session(1, morning("2026-12-21"), 90),
  ];

  it("compares a period in progress with the same stretch, and says so", () => {
    expect(change(history(sessions), week)).toEqual({
      activeMs: 30 * MINUTE,
      sessions: 0,
      activeDays: 0,
      sameStretch: true,
      approximate: false,
    });
  });

  const evening = (day: string) => at(`${day}T17:00:00Z`);
  const sixInTheEvening = { now: evening("2026-12-23") + HOUR, tzOffsetMin: () => 0 };
  const running = session(1, evening("2026-12-23"), 60, { endReason: "open" });
  const long = (day: string, over = {}) => session(1, evening(day), 240, over);
  const first = session(2, morning("2024-01-02"), 5);
  const changeAtSix = (view: PlayHistory, span: PeriodSpan) =>
    reportChange(
      reportOf(view, span, sixInTheEvening),
      periodReport({
        ...view,
        calendar: sixInTheEvening,
        period: previousPeriod(span, sixInTheEvening),
      }),
    );

  it.each([
    ["day", "2026-12-22"],
    ["week", "2026-12-16"],
    ["month", "2026-11-23"],
    ["year", "2025-12-23"],
  ] as const)("counts a session that crossed the cut only up to it (%s)", (unit, day) => {
    const view = { ...history([first, long(day)]), open: [running] };
    expect(changeAtSix(view, { unit })).toMatchObject({
      activeMs: 0,
      sessions: 0,
      activeDays: 0,
      sameStretch: true,
      approximate: false,
    });
  });

  it("gives every number of a cut period as it stood at the cut", () => {
    const crossed = long("2026-12-22", { activeMs: 120 * MINUTE, idleMs: 120 * MINUTE });
    const other = session(2, evening("2026-12-22") + 30 * MINUTE, 90);
    const view = history([first, crossed, other]);
    const period = previousPeriod({ unit: "day" }, sixInTheEvening);
    const { totals, whole, games } = periodReport({ ...view, calendar: sixInTheEvening, period });
    expect(totals).toMatchObject({ gamesMs: HOUR, sharedMs: 30 * MINUTE, approximate: true });
    expect(whole).toMatchObject({ idleMs: 30 * MINUTE, longest: { activeMs: 30 * MINUTE } });
    expect(whole?.hours[17].activeMs).toBe(HOUR);
    expect(games.map((g) => g.lastPlayed)).toEqual([period.to, period.to]);
    expect(games.map((g) => g.lastKept)).toContain(crossed.end);
  });

  it("cuts the time without input of a session that crossed the cut", () => {
    const crossed = long("2026-12-22", { activeMs: 4 * HOUR, noInputMs: 2 * HOUR });
    const period = previousPeriod({ unit: "day" }, sixInTheEvening);
    const { whole } = periodReport({
      ...history([first, crossed]),
      calendar: sixInTheEvening,
      period,
    });
    expect(whole).toMatchObject({ inputMs: 30 * MINUTE, noInputMs: 30 * MINUTE });
  });

  it("leaves a session whole in a period that ended", () => {
    const view = history([first, long("2026-12-22")]);
    const span = { unit: "day", day: dayIndex(evening("2026-12-22")) } as const;
    expect(reportOf(view, span, sixInTheEvening).totals).toMatchObject({
      activeMs: 4 * HOUR,
      approximate: false,
    });
  });

  it("is approximate when the share of a session before the cut is estimated", () => {
    const view = { ...history([first, long("2026-12-22", { activeMs: HOUR })]), open: [running] };
    expect(changeAtSix(view, { unit: "day" })).toMatchObject({
      activeMs: 45 * MINUTE,
      approximate: true,
    });
  });

  it("is approximate when a daily total crosses the cut, and not when it ended before", () => {
    const crossing = session(1, NOW - 7 * DAY - 30 * MINUTE, 60);
    const ended = session(1, morning("2026-12-16"), 60);
    const folding = (day: Session) => foldedBefore([...sessions, day], morning("2026-12-17"), 0);
    expect(change(folding(crossing), week)).toMatchObject({ sameStretch: true, approximate: true });
    expect(change(folding(ended), week)).toMatchObject({ sameStretch: true, approximate: false });
  });

  it("is unknown when the history begins too late", () => {
    expect(change(history(sessions.slice(1)), week)).toBeNull();
  });
});

describe("earlier time", () => {
  const total = { appId: 1, origin: "elsewhere", activeMs: 40 * HOUR, at: 1 };
  const earlier = [
    { ...total, activeMs: 41 * HOUR, at: 2 },
    total,
    { ...total, origin: "another", activeMs: -HOUR },
  ];

  it("is the newest total of each source", () => {
    expect(earlierTime({ earlier })).toEqual([earlier[0], earlier[2]]);
    expect(earlierTime({})).toEqual([]);
  });

  it("changes no number of a report", () => {
    const view = history(randomSessions(3, 40, 30, T0));
    const calendar = { now: T0, tzOffsetMin: () => 0 };
    const span = { lastDays: 30 };
    expect(reportOf({ ...view, earlier }, span, calendar)).toEqual(reportOf(view, span, calendar));
  });
});
