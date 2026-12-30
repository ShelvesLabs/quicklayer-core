import { describe, expect, it } from "vitest";
import {
  engineSettings,
  hiddenGames,
  idleLeftOut,
  withHidden,
  withIdleLeftOut,
} from "../../src/engine/settings";

describe("engine settings", () => {
  it("reads declared settings defensively", () => {
    expect(engineSettings({})).toEqual({
      retentionDays: 30,
      minSessionMinutes: 5,
      mergeGapMinutes: 2,
      showCurrentSession: true,
      hiddenGames: [],
      idleLeftOut: [],
    });
    expect(
      engineSettings({ retentionDays: "90", minSessionMinutes: "x", showCurrentSession: false }),
    ).toEqual({
      retentionDays: 90,
      minSessionMinutes: 5,
      mergeGapMinutes: 2,
      showCurrentSession: false,
      hiddenGames: [],
      idleLeftOut: [],
    });
  });

  it("reads how soon a game opened again joins its session, 2 minutes when unset", () => {
    expect(engineSettings({ mergeGapMinutes: 7 }).mergeGapMinutes).toBe(7);
    expect(engineSettings({ mergeGapMinutes: "x" }).mergeGapMinutes).toBe(2);
  });

  it("keeps the hidden games as app ids, skipping anything else in the stored text", () => {
    expect(hiddenGames({ hiddenGames: " 7, 12,x,7,-1, 0,3.5" })).toEqual([7, 12]);
    expect(hiddenGames({ hiddenGames: 7 })).toEqual([]);
    expect(withHidden({ hiddenGames: "7" }, 12, true)).toBe("7,12");
    expect(withHidden({ hiddenGames: "7,12" }, 12, true)).toBe("7,12");
    expect(withHidden({ hiddenGames: "7,12" }, 7, false)).toBe("12");
    expect(engineSettings({ hiddenGames: "7,12" }).hiddenGames).toEqual([7, 12]);
  });

  it("keeps the games whose time without input is left out, as app ids", () => {
    expect(engineSettings({ idleLeftOut: "7, 12,x" }).idleLeftOut).toEqual([7, 12]);
    expect(idleLeftOut({ idleLeftOut: 4 })).toEqual([]);
    expect(withIdleLeftOut({ idleLeftOut: "7" }, 12, true)).toBe("7,12");
    expect(withIdleLeftOut({ idleLeftOut: "7,12" }, 7, false)).toBe("12");
  });
});
