import { describe, expect, it } from "vitest";
import {
  type AlreadyRunning,
  type AppNotice,
  noticeSignal,
  runningSignal,
} from "../../src/capture/signals";
import { type CaptureSignal, MAX_APP_ID } from "../../src/sessions/events";
import { T0 } from "../helpers";

const NOT_APPS = [undefined, 0, -7, 2.5, MAX_APP_ID + 1, "7"] as (number | undefined)[];

const TOLD: readonly [string, AppNotice, CaptureSignal][] = [
  [
    "a start",
    { kind: "app.start", appId: 7, name: "Seven", exact: true },
    { kind: "app.start", appId: 7, name: "Seven" },
  ],
  [
    "a start without a name",
    { kind: "app.start", appId: MAX_APP_ID, exact: true },
    { kind: "app.start", appId: MAX_APP_ID },
  ],
  [
    "a start with an empty name",
    { kind: "app.start", appId: 7, name: "", exact: true },
    { kind: "app.start", appId: 7 },
  ],
  [
    "an inferred start",
    { kind: "app.start", appId: 7, name: "Seven", exact: false },
    { kind: "app.start", appId: 7, name: "Seven", snapshot: true },
  ],
  [
    "a stop, its name left out",
    { kind: "app.stop", appId: 7, name: "Seven", exact: true },
    { kind: "app.stop", appId: 7 },
  ],
  [
    "an inferred stop",
    { kind: "app.stop", appId: 7, exact: false },
    { kind: "app.stop", appId: 7, uncertain: true },
  ],
  ["a sleep", { kind: "suspend", exact: true }, { kind: "suspend" }],
  ["an inferred sleep", { kind: "suspend", exact: false }, { kind: "suspend", uncertain: true }],
  ["a wake", { kind: "resume", exact: true }, { kind: "resume" }],
  ["an inferred wake", { kind: "resume", exact: false }, { kind: "resume", uncertain: true }],
  ["an active user", { kind: "active", exact: true }, { kind: "idle", state: "active" }],
  ["an idle user", { kind: "idle", exact: true }, { kind: "idle", state: "idle" }],
  ["an inferred activity", { kind: "active", exact: false }, { kind: "idle", state: "active" }],
  ["an activity not known", { kind: "unknown", exact: false }, { kind: "idle", state: "unknown" }],
];

describe("what a place tells", () => {
  it.each(TOLD)("reads %s", (_, notice, signal) => {
    expect(noticeSignal(notice)).toStrictEqual(signal);
  });

  it.each(NOT_APPS)("reads nothing from the start or stop of %s", (appId) => {
    expect(noticeSignal({ kind: "app.start", appId, exact: true })).toBeNull();
    expect(noticeSignal({ kind: "app.stop", appId, exact: true })).toBeNull();
  });

  it("reads nothing from a kind it does not know", () => {
    const other = { kind: "ui.mode", appId: 7, exact: true } as unknown as AppNotice;
    expect(noticeSignal(other)).toBeNull();
  });
});

describe("an app already running", () => {
  it("starts when it is known to have started", () => {
    expect(runningSignal({ appId: 7, name: "Seven", since: T0 })).toStrictEqual({
      signal: { kind: "app.start", appId: 7, name: "Seven" },
      at: T0,
    });
    expect(runningSignal({ appId: 7, since: 0 })?.at).toBe(0);
  });

  it("is a snapshot without a time when its start is not known", () => {
    expect(runningSignal({ appId: 7, name: "" })).toStrictEqual({
      signal: { kind: "app.start", appId: 7, snapshot: true },
    });
  });

  it.each(NOT_APPS)("is nothing with the id %s", (appId) => {
    expect(runningSignal({ appId, since: T0 } as AlreadyRunning)).toBeNull();
  });
});
