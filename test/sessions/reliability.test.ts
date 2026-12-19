import { describe, expect, it } from "vitest";
import { isCaptureSignal } from "../../src/sessions/events";
import { buildSessions } from "../../src/sessions/sessions";
import { HOUR, MINUTE } from "../../src/shared/time";
import { events, T0 } from "../helpers";

const active = { kind: "idle", state: "active" } as const;
const ACCOUNT_A = "a".repeat(32);
const ACCOUNT_B = "b".repeat(32);
const SHORTCUT = 4241608999;

const only = (ev: ReturnType<typeof events>, now = T0 + 6 * HOUR) =>
  buildSessions(ev.list(), now).sessions;

describe("signals for accounts, battery and uncertain sleep", () => {
  it("accepts them well formed and refuses bad levels and accounts", () => {
    const good = [
      { kind: "battery", level: 0, charging: false },
      { kind: "battery", level: 100, charging: true },
      { kind: "account", id: ACCOUNT_A },
      { kind: "account", id: null },
      { kind: "suspend", uncertain: true },
      { kind: "resume", uncertain: false },
      { kind: "app.stop", appId: 1, uncertain: true },
    ];
    for (const signal of good) expect(isCaptureSignal(signal)).toBe(true);
    const bad = [
      { kind: "battery", level: -1, charging: false },
      { kind: "battery", level: 101, charging: false },
      { kind: "battery", level: Number.NaN, charging: false },
      { kind: "battery", level: 50 },
      { kind: "account", id: "A".repeat(32) },
      { kind: "account", id: "abc" },
      { kind: "account" },
      { kind: "suspend", uncertain: "yes" },
      { kind: "app.stop", appId: 1, uncertain: 1 },
    ];
    for (const signal of bad) expect(isCaptureSignal(signal)).toBe(false);
  });
});

describe("repeated and late events", () => {
  it("ignores a start replayed after its stop", () => {
    // The copy carries the start's own times, earlier than the stop on the monotonic clock.
    const ev = events().start(1, 0, 7).add(1, 0, active).stop(1, 40, 7).start(1, 0, 7);
    const built = buildSessions(ev.list(), T0 + 6 * HOUR);
    expect(built.sessions).toHaveLength(1);
    expect(built.open).toEqual([]);
    expect(built.sessions[0].activeMs).toBe(40 * MINUTE);
  });

  it("keeps a real restart after the wall clock went back", () => {
    const ev = events()
      .start(1, 0, 7)
      .add(1, 0, active)
      .stop(1, 30, 7)
      .add(1, -30, { kind: "app.start", appId: 7 }, 40)
      .add(1, 0, { kind: "app.stop", appId: 7 }, 70);
    expect(only(ev).map((s) => s.activeMs)).toEqual([30 * MINUTE, 30 * MINUTE]);
  });

  it("counts a shortcut like any game", () => {
    const ev = events()
      .start(1, 0, SHORTCUT, "Pixel Garden")
      .add(1, 0, active)
      .stop(1, 50, SHORTCUT);
    expect(only(ev)).toMatchObject([{ appId: SHORTCUT, activeMs: 50 * MINUTE }]);
  });
});

describe("sleep not seen cleanly", () => {
  const slept = () => events().start(1, 0).add(1, 0, active).add(1, 30, { kind: "suspend" }, 30);

  it("takes input after a lost resume as the resume", () => {
    const [session] = only(slept().add(1, 50, active, 30).stop(1, 80, 1, 60));
    expect(session.activeMs).toBe(60 * MINUTE);
    expect(session.interruptions).toBe(1);
    expect(session.flags.suspendUncertain).toBe(true);
  });

  it("takes another game's start as the resume", () => {
    const built = buildSessions(
      slept()
        .add(1, 50, { kind: "app.start", appId: 2 }, 30)
        .stop(1, 80, 1, 60)
        .stop(1, 80, 2, 60)
        .list(),
      T0 + 6 * HOUR,
    );
    expect(built.sessions.find((s) => s.appId === 1)).toMatchObject({
      activeMs: 60 * MINUTE,
      flags: { suspendUncertain: true },
    });
  });

  it("does not take a checkpoint as the resume", () => {
    const [session] = only(slept().add(1, 50, { kind: "checkpoint" }, 30).stop(1, 80, 1, 60));
    expect(session.activeMs).toBe(30 * MINUTE);
    expect(session.flags.suspendUncertain).toBe(true);
  });

  it("flags a session that ends while suspended", () => {
    const [session] = only(slept().stop(1, 90, 1, 30));
    expect(session).toMatchObject({ activeMs: 30 * MINUTE, flags: { suspendUncertain: true } });
  });

  it("marks the end estimated when the source is not sure of the stop", () => {
    const sure = events().start(1, 0).add(1, 0, active).stop(1, 30);
    expect(only(sure)[0].flags.endUncertain).toBeUndefined();
    const unsure = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 30, { kind: "app.stop", appId: 1, uncertain: true });
    expect(only(unsure)[0]).toMatchObject({
      activeMs: 30 * MINUTE,
      endReason: "stop",
      flags: { endUncertain: true },
    });
  });

  it("flags a resume with no suspend and an uncertain suspend", () => {
    const noSuspend = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 30, { kind: "resume" })
      .stop(1, 60);
    expect(only(noSuspend)[0].flags.suspendUncertain).toBe(true);
    const unsure = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 30, { kind: "suspend", uncertain: true }, 30)
      .add(1, 40, { kind: "resume" }, 30)
      .stop(1, 70, 1, 60);
    expect(only(unsure)[0]).toMatchObject({
      activeMs: 60 * MINUTE,
      flags: { suspendUncertain: true },
    });
  });

  it("reads a forward wall gap as sleep only when a resume follows within two minutes", () => {
    const gap = (resumeAfter: number) =>
      buildSessions(
        events()
          .start(1, 0)
          .add(1, 0, active)
          .add(1, 40, active, 10)
          .add(1, 40 + resumeAfter, { kind: "resume" }, 10 + resumeAfter)
          .stop(1, 60, 1, 30)
          .list(),
        T0 + 6 * HOUR,
      );
    const soon = gap(1);
    expect(soon.sessions[0]).toMatchObject({ activeMs: 30 * MINUTE, end: T0 + 60 * MINUTE });
    expect(soon.report.clock.adjustments).toBe(0);
    const late = gap(5);
    expect(late.sessions[0]).toMatchObject({ activeMs: 30 * MINUTE, end: T0 + 30 * MINUTE });
    expect(late.report.clock.adjustments).toBe(1);
  });

  it("leaves a clean sleep unflagged", () => {
    const [session] = only(slept().add(1, 40, { kind: "resume" }, 30).stop(1, 70, 1, 60));
    expect(session.activeMs).toBe(60 * MINUTE);
    expect(session.flags.suspendUncertain).toBeUndefined();
  });
});

describe("a sleep, an edition restart and a client restart in one evening", () => {
  const idle = { kind: "idle", state: "idle" } as const;
  const checkpoint = { kind: "checkpoint" } as const;
  const SNAPSHOT = { kind: "app.start", appId: SHORTCUT, snapshot: true } as const;
  // The device sleeps from minute 6 to 11; the source sends input and the resume, never the suspend.
  // The edition restarts at minute 19 with the shortcut running, and replays its start twice. The client
  // restart at minute 30 sends the shortcut's stop, then the plugin's run ends with the client.
  const evening = () =>
    events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 4, idle)
      .add(1, 5, checkpoint)
      .add(1, 11, active, 6)
      .add(1, 11, { kind: "resume" }, 6)
      .add(1, 13, { kind: "app.stop", appId: 1 }, 8)
      .add(1, 15, { kind: "app.start", appId: SHORTCUT }, 10)
      .add(1, 15, active, 10)
      .add(1, 18, checkpoint, 13)
      .add(2, 19, SNAPSHOT, 100)
      .add(2, 19, SNAPSHOT, 100)
      .add(2, 22, { kind: "app.stop", appId: SHORTCUT }, 103)
      .add(2, 22.5, { kind: "app.start", appId: SHORTCUT }, 103.5)
      .add(2, 22.6, active, 103.6)
      .add(2, 30, { kind: "app.stop", appId: SHORTCUT }, 111)
      .add(3, 30.5, idle, 200)
      .list();
  const built = () => buildSessions(evening(), T0 + HOUR, {}, 3);

  it("keeps later events in place when the resume comes without the suspend", () => {
    const { sessions, report } = built();
    expect(sessions.map((s) => [s.start, s.end])).toEqual([
      [T0, T0 + 13 * MINUTE],
      [T0 + 15 * MINUTE, T0 + 30 * MINUTE],
    ]);
    expect(sessions[0]).toMatchObject({
      activeMs: 6 * MINUTE,
      idleMs: 2 * MINUTE,
      interruptions: 1,
      flags: { suspendUncertain: true },
    });
    expect(sessions[0].flags.clockAdjusted).toBeUndefined();
    expect(report.clock.adjustments).toBe(0);
  });

  it("merges two identical starts after the edition restart into one session", () => {
    const shortcut = built().sessions.filter((s) => s.appId === SHORTCUT);
    expect(shortcut).toHaveLength(1);
    expect(shortcut[0]).toMatchObject({ restarts: 1, interruptions: 1 });
  });

  it("counts an unknown idle state as active and uncertain", () => {
    const [, shortcut] = built().sessions;
    // Three minutes before the restart, one across it, three with the idle state unknown, then 7.5.
    expect(shortcut.activeMs).toBeCloseTo(14.5 * MINUTE, 0);
    expect(shortcut.uncertainMs).toBeCloseTo(4.1 * MINUTE, 0);
  });

  it("ends the session at the stop the client restart sends", () => {
    const { sessions, report } = built();
    expect(sessions[1].endReason).toBe("stop");
    expect(sessions[1].flags.endUncertain).toBeUndefined();
    expect(report.recovered).toBe(0);
  });
});

describe("accounts on sessions", () => {
  it("gives each session the account of its run before its start", () => {
    const ev = events()
      .add(1, 0, { kind: "account", id: ACCOUNT_A })
      .start(1, 0, 1)
      .add(1, 0, active)
      .stop(1, 30, 1)
      .add(1, 40, { kind: "account", id: ACCOUNT_B })
      .start(1, 50, 2)
      .stop(1, 90, 2)
      .start(2, 100, 3)
      .add(2, 100, active)
      .stop(2, 130, 3);
    expect(only(ev).map((s) => s.account)).toEqual([ACCOUNT_A, ACCOUNT_B, undefined]);
  });

  it("adopts the first account known while the session runs", () => {
    const ev = events()
      .start(1, 0, 1)
      .add(1, 0, active)
      .add(1, 1, { kind: "account", id: ACCOUNT_A })
      .add(1, 2, { kind: "account", id: ACCOUNT_B })
      .stop(1, 30, 1);
    expect(only(ev)[0].account).toBe(ACCOUNT_A);
  });
});

describe("battery", () => {
  const sample = (level: number, charging = false) =>
    ({ kind: "battery", level, charging }) as const;
  const session = (...samples: [number, ReturnType<typeof sample>][]) => {
    const ev = events().start(1, 0).add(1, 0, active);
    for (const [min, s] of samples) ev.add(1, min, s);
    return only(ev.stop(1, 60))[0];
  };

  it("reads a discharge from the first and last samples", () => {
    expect(session([1, sample(80)], [30, sample(71)], [59, sample(64)]).battery).toEqual({
      state: "discharge",
      from: 80,
      to: 64,
    });
  });

  it("reads a charge when a sample charges or the level rose", () => {
    expect(session([1, sample(50)], [59, sample(48, true)]).battery?.state).toBe("charge");
    expect(session([1, sample(50)], [59, sample(60)]).battery?.state).toBe("charge");
  });

  it("counts only what was used off power when the charger came and went mid-session", () => {
    const battery = session(
      [1, sample(80)],
      [10, sample(74)],
      [20, sample(76, true)],
      [30, sample(85, true)],
      [40, sample(83)],
      [59, sample(72)],
    ).battery;
    expect(battery).toEqual({
      state: "charge",
      from: 80,
      to: 72,
      used: 17,
      usedMs: 28 * MINUTE,
      unplugged: true,
    });
  });

  it("leaves out a rise between samples off power, a charger plugged in between them", () => {
    const battery = session(
      [1, sample(80)],
      [20, sample(75)],
      [40, sample(79)],
      [59, sample(70)],
    ).battery;
    expect(battery).toEqual({
      state: "discharge",
      from: 80,
      to: 70,
      used: 14,
      usedMs: 38 * MINUTE,
    });
  });

  it("is not unplugged while the last sample is on the charger", () => {
    const battery = session([1, sample(60)], [30, sample(50)], [59, sample(55, true)]).battery;
    expect(battery).toEqual({ state: "charge", from: 60, to: 55, used: 10, usedMs: 29 * MINUTE });
  });

  it("keeps a whole session on the charger as a charge with no use", () => {
    expect(session([1, sample(40, true)], [59, sample(58, true)]).battery).toEqual({
      state: "charge",
      from: 40,
      to: 58,
    });
  });

  it("has no reading with one sample or none", () => {
    expect(session([1, sample(80)]).battery).toBeUndefined();
    expect(session().battery).toBeUndefined();
  });

  it("ignores samples taken while suspended", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 1, sample(80))
      .add(1, 10, { kind: "suspend" }, 10)
      .add(1, 20, sample(79), 10)
      .add(1, 30, { kind: "resume" }, 10)
      .stop(1, 60, 1, 40);
    expect(only(ev)[0].battery).toBeUndefined();
  });
});
