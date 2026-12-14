import { describe, expect, it } from "vitest";
import { engineSettings, hiddenGames, withHidden } from "../../src/engine/settings";

describe("engine settings", () => {
  it("reads declared settings defensively", () => {
    expect(engineSettings({})).toEqual({
      retentionDays: 30,
      minSessionMinutes: 5,
      showCurrentSession: true,
      hiddenGames: [],
    });
    expect(
      engineSettings({ retentionDays: "90", minSessionMinutes: "x", showCurrentSession: false }),
    ).toEqual({
      retentionDays: 90,
      minSessionMinutes: 5,
      showCurrentSession: false,
      hiddenGames: [],
    });
  });

  it("keeps the hidden games as app ids, skipping anything else in the stored text", () => {
    expect(hiddenGames({ hiddenGames: " 7, 12,x,7,-1, 0,3.5" })).toEqual([7, 12]);
    expect(hiddenGames({ hiddenGames: 7 })).toEqual([]);
    expect(withHidden({ hiddenGames: "7" }, 12, true)).toBe("7,12");
    expect(withHidden({ hiddenGames: "7,12" }, 12, true)).toBe("7,12");
    expect(withHidden({ hiddenGames: "7,12" }, 7, false)).toBe("12");
    expect(engineSettings({ hiddenGames: "7,12" }).hiddenGames).toEqual([7, 12]);
  });
});
