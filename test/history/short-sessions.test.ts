import { describe, expect, it } from "vitest";
import { shortSessions } from "../../src/history/short-sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { T0 } from "../helpers";
import { played } from "./changes";

const lasting = (id: string, start: number, minutes: number) =>
  played(id, start, { end: start + minutes * MINUTE, activeMs: minutes * MINUTE });

const view = {
  sessions: [
    lasting("1@1", T0 - 9 * DAY, 6),
    lasting("2@2", T0 - 3 * DAY, 10),
    lasting("1@3", T0 - 2 * DAY, 11),
    lasting("1@4", T0 - DAY, 5),
    lasting("1@5", T0 - 6 * MINUTE, 5),
  ],
};

const found = (over: object = {}) =>
  shortSessions(view, { maxMs: 10 * MINUTE, now: T0, ...over }).sessions.map((s) => s.id);

describe("short sessions", () => {
  it("are found by their time, but for one that may still go on", () => {
    expect(shortSessions(view, { maxMs: 10 * MINUTE, now: T0 })).toEqual({
      sessions: [view.sessions[0], view.sessions[1], view.sessions[3]],
      activeMs: 21 * MINUTE,
      games: [1, 2],
    });
    expect(found({ now: T0 + HOUR })).toContain("1@5");
  });

  it("are narrowed by period and by game", () => {
    expect(found({ from: T0 - 3 * DAY })).toEqual(["2@2", "1@4"]);
    expect(found({ to: T0 - 3 * DAY })).toEqual(["1@1"]);
    expect(found({ games: new Set([2]) })).toEqual(["2@2"]);
    expect(found({ games: new Set() })).toEqual([]);
  });
});
