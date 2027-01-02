import { describe, expect, it } from "vitest";
import { isCaptureSignal, isRawEvent } from "../../src/sessions/events";
import { T0 } from "../helpers";

describe("events", () => {
  it("accepts well-formed signals and events, refuses malformed ones", () => {
    const good = [
      { kind: "app.start", appId: 7, name: "Seven", snapshot: true },
      { kind: "app.stop", appId: 7 },
      { kind: "app.start", appId: 4241608999 },
      { kind: "app.stop", appId: 4294967295 },
      { kind: "focus", state: "background" },
      { kind: "idle", state: "unknown" },
      { kind: "suspend" },
      { kind: "resume" },
      { kind: "clock.jump", deltaMs: -60_000 },
      { kind: "checkpoint" },
      { kind: "run.stop" },
      { kind: "run.stop", paused: true },
    ];
    expect(good.filter((signal) => !isCaptureSignal(signal))).toEqual([]);
    const bad = [
      { kind: "nope" },
      { kind: "app.start", appId: "" },
      { kind: "app.start", appId: "7" },
      { kind: "app.start", appId: 0 },
      { kind: "app.stop", appId: 2.5 },
      { kind: "app.stop", appId: 4294967296 },
      { kind: "app.start", appId: 7, name: 7 },
      { kind: "app.stop" },
      { kind: "focus", state: "idle" },
      { kind: "idle", state: "focused" },
      { kind: "clock.jump", deltaMs: Number.NaN },
      { kind: "run.stop", paused: false },
      null,
      "checkpoint",
    ];
    expect(bad.filter((signal) => isCaptureSignal(signal))).toEqual([]);
    const stamp = { seq: 1, run: 1, at: T0, mono: 0 };
    expect(isRawEvent({ kind: "checkpoint", ...stamp })).toBe(true);
    const partial = (["seq", "run", "at", "mono"] as const).map((missing) => {
      const { [missing]: _dropped, ...rest } = stamp;
      return { kind: "checkpoint", ...rest };
    });
    expect(partial.filter((event) => isRawEvent(event))).toEqual([]);
    expect(isRawEvent({ kind: "checkpoint", ...stamp, at: Number.POSITIVE_INFINITY })).toBe(false);
    expect(isRawEvent({ kind: "nope", ...stamp })).toBe(false);
  });
});
