import { describe, expect, it } from "vitest";
import type { EngineState } from "../../src/engine/engine";
import { consentedAreas, nativeAreaOn, withConsent } from "../../src/native/native";
import {
  carryNotices,
  followNotices,
  type Notice,
  type NoticeEngine,
  type NoticeRules,
  noticeRules,
} from "../../src/notices/notices";
import type { BatteryReading, Session } from "../../src/sessions/sessions";
import { createStore } from "../../src/shared/store";
import type { CurrentSession } from "../../src/stats/summary";

const MINUTE = 60_000;

const ON = {
  showNotices: true,
  noticeDuration: true,
  noticeBattery: true,
  noticeSummary: true,
  noticeSaveFailed: true,
};

const PERFORMANCE = {
  nativeIntegrations: true,
  nativePerformance: true,
  nativeConsent: "performance",
};

describe("the native integrations", () => {
  it("turn an area on only with the master, its switch and the consent", () => {
    expect(nativeAreaOn(PERFORMANCE, "performance")).toBe(true);
    expect(nativeAreaOn({ ...PERFORMANCE, nativeIntegrations: false }, "performance")).toBe(false);
    expect(nativeAreaOn({ ...PERFORMANCE, nativePerformance: false }, "performance")).toBe(false);
    expect(nativeAreaOn({ ...PERFORMANCE, nativeConsent: "" }, "performance")).toBe(false);
  });

  it("read the consent defensively and add to it once", () => {
    expect(consentedAreas({ nativeConsent: " performance ,notices,later" })).toEqual([
      "performance",
    ]);
    expect(consentedAreas({ nativeConsent: 3 })).toEqual([]);
    expect(withConsent({ nativeConsent: "performance" }, ["performance"])).toBe("performance");
  });
});

/** Settings kept in memory, with each write. */
function storedSettings(initial: Record<string, unknown>) {
  const values: Record<string, unknown> = { ...initial };
  const writes: string[] = [];
  return {
    values,
    writes,
    get: () => ({ ...values }),
    set(id: string, value: boolean) {
      values[id] = value;
      writes.push(`${id}=${value}`);
    },
  };
}

describe("the notices read from the stored native switch", () => {
  const stored = {
    nativeIntegrations: true,
    nativeNotices: true,
    nativeConsent: "notices,performance",
    noticeDuration: true,
  };

  it("turn on where the switch, the master and the consent say so, and the switch is cleared", () => {
    const settings = storedSettings(stored);
    expect(carryNotices(settings)).toBe(true);
    expect(settings.writes).toEqual(["showNotices=true", "nativeNotices=false"]);
    expect(noticeRules(settings.get())?.kinds).toEqual(new Set(["duration"]));
    expect(carryNotices(settings)).toBe(false);
    settings.set("showNotices", false);
    carryNotices(settings);
    expect(noticeRules(settings.get())).toBeNull();
  });

  it("stay off when any of the three says otherwise, writing only that switch", () => {
    for (const off of [
      { nativeIntegrations: false },
      { nativeConsent: "performance" },
      { nativeNotices: false },
    ]) {
      const settings = storedSettings({ ...stored, ...off });
      expect(carryNotices(settings)).toBe(false);
      expect(settings.writes.filter((write) => write.startsWith("showNotices"))).toEqual([]);
      expect(noticeRules(settings.get())).toBeNull();
    }
    const fresh = storedSettings({});
    carryNotices(fresh);
    expect(fresh.writes).toEqual([]);
  });
});

describe("the notice rules", () => {
  it("are null while the notices are off, and read each kind and value", () => {
    expect(noticeRules({ ...ON, showNotices: false })).toBeNull();
    expect(noticeRules({ ...ON, showNotices: undefined })).toBeNull();
    const rules = noticeRules({ ...ON, noticeSummary: false, noticeDurationMinutes: 90 });
    expect([...(rules?.kinds ?? [])]).toEqual(["duration", "battery", "save-failed"]);
    expect(rules?.afterMs).toBe(90 * MINUTE);
    expect(rules?.batteryBelow).toBe(20);
  });

  it("keep the defaults for values out of range or of the wrong type", () => {
    const rules = noticeRules({ ...ON, noticeDurationMinutes: 5, noticeBatteryLevel: "10" });
    expect(rules?.afterMs).toBe(60 * MINUTE);
    expect(rules?.batteryBelow).toBe(20);
  });
});

/** An engine whose running session, battery and closed sessions a test sets by hand. */
function fakeEngine() {
  const state = createStore({ saveFailed: false, revision: 0 } as EngineState);
  let current: CurrentSession | null = null;
  let battery: BatteryReading | undefined;
  let closed: Session[] = [];
  const engine = {
    state,
    current: () => current,
    detail: () => ({ sessions: current ? [{ ...current, battery }] : [] }),
    summary: () => ({ games: [{ appId: 7, activeMs: 300 * MINUTE }] }),
    historyView: () => ({ now: 0, view: { sessions: closed } }),
  } as unknown as NoticeEngine;
  const change = () => state.set({ revision: state.get().revision + 1 });
  return {
    engine,
    run(activeMs: number, reading?: BatteryReading) {
      current = {
        appId: 7,
        name: "Moss",
        start: 1,
        activeMs,
        uncertainMs: 0,
        startUncertain: false,
      };
      battery = reading;
      change();
    },
    stop(kept: boolean) {
      closed = kept && current ? [current as unknown as Session] : [];
      current = null;
      change();
    },
    saveFailed(failed: boolean) {
      state.set({ saveFailed: failed });
    },
  };
}

function following(rules: () => NoticeRules | null = () => noticeRules(ON)) {
  const fake = fakeEngine();
  const told: Notice[] = [];
  const unfollow = followNotices(fake.engine, { notify: (n) => void told.push(n) }, rules);
  return { ...fake, told, unfollow };
}

const draining = (to: number): BatteryReading => ({ state: "discharge", from: 80, to });

describe("the notices", () => {
  it("tell the session's length once, when it is reached", () => {
    const f = following();
    f.run(10 * MINUTE);
    f.run(60 * MINUTE);
    f.run(70 * MINUTE);
    expect(f.told).toEqual([{ kind: "duration", appId: 7, name: "Moss", activeMs: 60 * MINUTE }]);
  });

  it("tell a low battery once, only while it drains", () => {
    const f = following();
    f.run(MINUTE, draining(40));
    f.run(2 * MINUTE, { state: "charge", from: 10, to: 15 });
    f.run(3 * MINUTE, draining(20));
    f.run(4 * MINUTE, draining(10));
    expect(f.told).toEqual([{ kind: "battery", appId: 7, name: "Moss", level: 20 }]);
  });

  it("tell a low battery after the device charged and was unplugged mid-session", () => {
    const f = following();
    f.run(MINUTE, draining(60));
    f.run(2 * MINUTE, { state: "charge", from: 80, to: 70 });
    f.run(3 * MINUTE, { state: "charge", from: 80, to: 30, unplugged: true });
    f.run(4 * MINUTE, { state: "charge", from: 80, to: 19, unplugged: true });
    expect(f.told).toEqual([{ kind: "battery", appId: 7, name: "Moss", level: 19 }]);
  });

  it("tell a low battery again once the device charged and was unplugged after it", () => {
    const f = following();
    f.run(MINUTE, draining(40));
    f.run(2 * MINUTE, draining(20));
    f.run(3 * MINUTE, { state: "charge", from: 80, to: 50 });
    f.run(4 * MINUTE, { state: "charge", from: 80, to: 45, unplugged: true });
    f.run(5 * MINUTE, { state: "charge", from: 80, to: 18, unplugged: true });
    expect(f.told).toEqual([
      { kind: "battery", appId: 7, name: "Moss", level: 20 },
      { kind: "battery", appId: 7, name: "Moss", level: 18 },
    ]);
  });

  it("give nothing for a session already past the length or the level when first seen", () => {
    const f = following();
    f.run(90 * MINUTE, draining(5));
    f.run(95 * MINUTE, draining(4));
    expect(f.told).toEqual([]);
  });

  it("give nothing for a length already reached when its notice is turned on", () => {
    let values: Record<string, unknown> = { ...ON, noticeDuration: false };
    const f = following(() => noticeRules(values));
    f.run(MINUTE);
    f.run(70 * MINUTE);
    values = ON;
    f.run(80 * MINUTE);
    expect(f.told).toEqual([]);
  });

  it("sum up a session the history kept, with the game's week", () => {
    const f = following();
    f.run(MINUTE);
    f.run(40 * MINUTE);
    f.stop(true);
    expect(f.told).toEqual([
      { kind: "summary", appId: 7, name: "Moss", activeMs: 40 * MINUTE, weekMs: 300 * MINUTE },
    ]);
  });

  it("give no summary for a session too short to keep", () => {
    const f = following();
    f.run(MINUTE);
    f.stop(false);
    expect(f.told).toEqual([]);
  });

  it("tell a failed save once until a signal is stored", () => {
    const f = following();
    f.saveFailed(true);
    f.saveFailed(true);
    f.saveFailed(false);
    f.saveFailed(true);
    expect(f.told).toEqual([{ kind: "save-failed" }, { kind: "save-failed" }]);
  });

  it("stay quiet while the rules are off, and after they stop", () => {
    const quiet = following(() => null);
    quiet.run(MINUTE, draining(50));
    quiet.run(90 * MINUTE, draining(5));
    quiet.saveFailed(true);
    expect(quiet.told).toEqual([]);
    const stopped = following();
    stopped.unfollow();
    stopped.saveFailed(true);
    expect(stopped.told).toEqual([]);
  });

  it("go on past a port that throws", () => {
    const fake = fakeEngine();
    const errors: unknown[] = [];
    followNotices(
      fake.engine,
      {
        notify: () => {
          throw new Error("no toast");
        },
      },
      () => noticeRules(ON),
      (error) => void errors.push(error),
    );
    fake.saveFailed(true);
    fake.saveFailed(false);
    fake.saveFailed(true);
    expect(errors).toHaveLength(2);
  });
});
