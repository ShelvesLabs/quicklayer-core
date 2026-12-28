import { describe, expect, it } from "vitest";
import { DAY, dayIndex, HOUR, MINUTE } from "../../src/shared/time";
import { dayPlay, type DaySession } from "../../src/stats/day";
import { dayStart, localDay } from "../../src/stats/periods";
import { at, calendarIn, foldedBefore, history, randomSessions, session } from "./plays";

const NOW = at("2026-12-23T14:00:00Z");
const utc = calendarIn("UTC", NOW);
const day = dayIndex(at("2026-12-20T00:00:00Z"));

const span = ({ from, to }: DaySession) => [
  new Date(from).toISOString().slice(11, 16),
  new Date(to).toISOString().slice(11, 16),
];

describe("a day's sessions", () => {
  it("come in order, with what started the day before and what goes on after", () => {
    const { sessions } = dayPlay(
      history([
        session(3, at("2026-12-20T23:00:00Z"), 120),
        session(2, at("2026-12-20T09:00:00Z"), 30),
        session(1, at("2026-12-19T23:00:00Z"), 90),
        session(4, at("2026-12-21T00:00:00Z"), 30),
        session(5, at("2026-12-19T22:00:00Z"), 120),
      ]),
      day,
      utc,
    );
    expect(sessions.map((s) => [s.session.appId, ...span(s), s.fromEve, s.goesOn])).toEqual([
      [1, "00:00", "00:30", true, false],
      [2, "09:00", "09:30", false, false],
      [3, "23:00", "00:00", false, true],
    ]);
    expect(sessions.map((s) => s.activeMs / MINUTE)).toEqual([30, 30, 60]);
  });

  it("take a lane each while they cross, and share one when they do not", () => {
    const start = at("2026-12-20T10:00:00Z");
    const { sessions, lanes } = dayPlay(
      history([
        session(1, start, 120),
        session(2, start + HOUR, 90),
        session(3, start + 2 * HOUR, 60),
        session(4, start + 5 * HOUR, 10),
      ]),
      day,
      utc,
    );
    expect(sessions.map((s) => s.lane)).toEqual([0, 1, 0, 0]);
    expect(lanes).toBe(2);
  });

  it("holds the running session, and a day with nothing is empty", () => {
    const open = [session(9, NOW - HOUR, 60, { endReason: "open" })];
    const today = dayPlay({ ...history([]), open }, dayIndex(NOW), utc);
    expect(today.sessions).toMatchObject([{ to: NOW, goesOn: false }]);
    expect(dayPlay(history([]), day, utc)).toMatchObject({ sessions: [], lanes: 0, totals: [] });
  });

  it("gives the totals of a folded day apart, with no hours", () => {
    const view = foldedBefore([session(1, at("2026-12-20T09:00:00Z"), 30)], NOW, 0);
    const { sessions, totals } = dayPlay(view, day, utc);
    expect(sessions).toEqual([]);
    expect(totals).toMatchObject([{ appId: 1, activeMs: 30 * MINUTE }]);
  });
});

describe("a day the clock changes on", () => {
  it.each([
    ["America/New_York", "2026-03-08", 23],
    ["America/New_York", "2026-11-01", 25],
    ["America/Sao_Paulo", "2018-11-04", 23],
  ])("in %s, %s, is filled by a session of %i hours", (timeZone, date, hours) => {
    const calendar = calendarIn(timeZone, NOW);
    const changed = at(`${date}T00:00:00Z`) / DAY;
    const whole = session(1, dayStart(changed - 1, calendar), 80 * 60);
    const { from, to, sessions } = dayPlay(history([whole]), changed, calendar);
    expect((to - from) / HOUR).toBe(hours);
    expect(sessions).toMatchObject([{ from, to, activeMs: hours * HOUR }]);
  });

  it("splits every session over its days with nothing lost or counted twice", () => {
    const now = at("2026-11-10T12:00:00Z");
    const calendar = calendarIn("America/New_York", now);
    const view = history(randomSessions(5, 200, 30, now));
    const today = localDay(now, calendar);
    const parts = Array.from(
      { length: 33 },
      (_, i) => dayPlay(view, today - i, calendar).sessions,
    ).flat();
    const total = (id: string) =>
      parts.filter((p) => p.session.id === id).reduce((n, p) => n + p.activeMs, 0);
    expect(view.sessions.map((s) => total(s.id))).toEqual(view.sessions.map((s) => s.activeMs));
    expect(parts.length).toBeGreaterThan(200);
  });
});
