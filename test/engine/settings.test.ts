import { describe, expect, it } from "vitest";
import { engineSettings } from "../../src/engine/settings";

describe("engine settings", () => {
  it("reads declared settings defensively", () => {
    expect(engineSettings({})).toEqual({
      retentionDays: 30,
      minSessionMinutes: 5,
      showCurrentSession: true,
    });
    expect(
      engineSettings({ retentionDays: "90", minSessionMinutes: "x", showCurrentSession: false }),
    ).toEqual({ retentionDays: 90, minSessionMinutes: 5, showCurrentSession: false });
  });
});
