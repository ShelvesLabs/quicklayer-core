import { describe, expect, it } from "vitest";
import { buildSessions } from "../../src/sessions/sessions";
import { normalizeTimes } from "../../src/sessions/clock";
import { HOUR, MINUTE } from "../../src/shared/time";
import { events, T0 } from "../helpers";

const active = { kind: "idle", state: "active" } as const;

describe("sessions", () => {
  it("builds one session from a start and a stop", () => {
    const ev = events().start(1, 0, 1, "Alpha").add(1, 0, active).stop(1, 60).list();
    const { sessions, open, report } = buildSessions(ev, T0 + 2 * HOUR);
    expect(open).toEqual([]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      id: "1@1",
      appId: 1,
      name: "Alpha",
      start: T0,
      end: T0 + HOUR,
      activeMs: HOUR,
      idleMs: 0,
      endReason: "stop",
      interruptions: 0,
    });
    expect(report.droppedShort).toBe(0);
  });

  it("leaves out of a session the name, play and account it does not have", () => {
    const ev = events().start(1, 0).add(1, 0, active).stop(1, 60).list();
    const [session] = buildSessions(ev, T0 + 2 * HOUR).sessions;
    for (const key of ["name", "play", "account"]) expect(session).not.toHaveProperty(key);
  });

  it("ignores launches under 5 minutes by default, or a custom minimum", () => {
    const ev = events().start(1, 0).add(1, 0, active).stop(1, 4).list();
    expect(buildSessions(ev, T0 + HOUR).sessions).toEqual([]);
    expect(buildSessions(ev, T0 + HOUR).report.droppedShort).toBe(1);
    expect(buildSessions(ev, T0 + HOUR, { minSessionMs: 3 * MINUTE }).sessions).toHaveLength(1);
  });

  it("ignores a duplicate start and a stop without a start", () => {
    const ev = events().stop(1, 0, 24).start(1, 1).start(1, 10, 1, "Late name").stop(1, 31).list();
    const { sessions } = buildSessions(ev, T0 + HOUR);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ activeMs: 30 * MINUTE, name: "Late name" });
  });

  it("keeps a session open in the live run, ending now", () => {
    const ev = events().start(1, 0).add(1, 0, active).list();
    const { sessions, open } = buildSessions(ev, T0 + 30 * MINUTE, {}, 1);
    expect(sessions).toEqual([]);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      endReason: "open",
      end: T0 + 30 * MINUTE,
      activeMs: 30 * MINUTE,
    });
  });

  it("tracks two apps running at once independently", () => {
    const ev = events().start(1, 0, 1).start(1, 10, 2).stop(1, 40, 1).stop(1, 50, 2).list();
    const { sessions } = buildSessions(ev, T0 + HOUR);
    expect(sessions.map((s) => [s.appId, s.activeMs / MINUTE])).toEqual([
      [1, 40],
      [2, 40],
    ]);
  });

  it("merges a quick restart into one session", () => {
    const ev = events().start(1, 0).add(1, 0, active).stop(1, 30).start(1, 31).stop(1, 61).list();
    const { sessions } = buildSessions(ev, T0 + 2 * HOUR);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      restarts: 1,
      interruptions: 1,
      activeMs: 60 * MINUTE,
      start: T0,
      end: T0 + 61 * MINUTE,
    });
  });

  it("does not merge when the gap is longer than the merge window", () => {
    const ev = events().start(1, 0).stop(1, 30).start(1, 35).stop(1, 65).list();
    expect(buildSessions(ev, T0 + 2 * HOUR).sessions).toHaveLength(2);
  });

  it("caps anomalous sessions and flags them", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .stop(1, 20 * 60)
      .list();
    const { sessions, report } = buildSessions(ev, T0 + 24 * HOUR);
    expect(sessions[0].activeMs).toBe(12 * HOUR);
    expect(sessions[0].flags.capped).toBe(true);
    expect(report.capped).toBe(1);
  });

  it("excludes idle time from active time; unknown state is uncertain", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 10, active)
      .add(1, 20, { kind: "idle", state: "idle" })
      .add(1, 50, active)
      .stop(1, 60)
      .list();
    const [s] = buildSessions(ev, T0 + 2 * HOUR).sessions;
    expect(s.idleMs).toBe(30 * MINUTE);
    expect(s.activeMs).toBe(30 * MINUTE);
    expect(s.uncertainMs).toBe(10 * MINUTE);
  });

  it("counts idle time as active and uncertain up to the limit, the rest as idle", () => {
    const idle = { kind: "idle", state: "idle" } as const;
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 1, idle)
      .add(1, 7, idle)
      .add(1, 30, active)
      .add(1, 40, idle)
      .stop(1, 45)
      .list();
    const [s] = buildSessions(ev, T0 + 2 * HOUR, { idleCountedMs: 10 * MINUTE }).sessions;
    expect(s.activeMs).toBe(26 * MINUTE);
    expect(s.idleMs).toBe(19 * MINUTE);
    expect(s.uncertainMs).toBe(15 * MINUTE);
  });

  it("keeps a session with no input after its first seconds", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 1 / 6, { kind: "idle", state: "idle" })
      .stop(1, 6)
      .list();
    const options = { idleCountedMs: 10 * MINUTE };
    expect(buildSessions(ev, T0 + HOUR, options).sessions[0]?.activeMs).toBe(6 * MINUTE);
    expect(buildSessions(ev, T0 + HOUR).sessions).toEqual([]);
  });

  it("keeps the idle time it counts as time without input", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 10, { kind: "idle", state: "idle" })
      .stop(1, 60)
      .list();
    const [s] = buildSessions(ev, T0 + 2 * HOUR, { idleCountedMs: Infinity }).sessions;
    expect(s).toMatchObject({ activeMs: HOUR, noInputMs: 50 * MINUTE, idleMs: 0 });
  });

  it("splits by the input reading once one comes, over the idle state", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, { kind: "idle", state: "idle" })
      .add(1, 10, { kind: "input", state: "active" })
      .add(1, 40, { kind: "input", state: "idle" })
      .stop(1, 60)
      .list();
    const [s] = buildSessions(ev, T0 + 2 * HOUR, { idleCountedMs: Infinity }).sessions;
    expect(s).toMatchObject({ activeMs: HOUR, noInputMs: 30 * MINUTE });
  });

  it("goes back to the client's activity after a restart with no input reading", () => {
    const idle = { kind: "idle", state: "idle" } as const;
    const ev = events()
      .start(1, 0)
      .add(1, 0, { kind: "input", state: "active" })
      .add(1, 0, idle)
      .stop(1, 30)
      .start(2, 31, 2)
      .add(2, 31, idle)
      .stop(2, 61, 2)
      .list();
    const options = { idleCountedMs: Infinity };
    const [first, second] = buildSessions(ev, T0 + 2 * HOUR, options).sessions;
    expect(first).not.toHaveProperty("noInputMs");
    expect(second).toMatchObject({ activeMs: 30 * MINUTE, noInputMs: 30 * MINUTE });
  });

  it("leaves out the time without input of the apps set so, as idle", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, { kind: "input", state: "active" })
      .add(1, 20, { kind: "input", state: "idle" })
      .stop(1, 60)
      .list();
    const options = { idleCountedMs: Infinity, idleLeftOut: [1] };
    const [s] = buildSessions(ev, T0 + 2 * HOUR, options).sessions;
    expect(s).toMatchObject({ activeMs: 20 * MINUTE, idleMs: 40 * MINUTE });
    expect(s).not.toHaveProperty("noInputMs");
  });

  it("counts long background periods as interruptions, short ones not", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, { kind: "focus", state: "focused" })
      .add(1, 10, { kind: "focus", state: "background" })
      .add(1, 11, { kind: "focus", state: "focused" })
      .add(1, 20, { kind: "focus", state: "background" })
      .add(1, 25, { kind: "focus", state: "focused" })
      .stop(1, 40)
      .list();
    const [s] = buildSessions(ev, T0 + HOUR).sessions;
    expect(s.interruptions).toBe(1);
  });

  it("keeps a session through a short sleep, without counting the sleep", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 20, { kind: "suspend" })
      .add(1, 30, { kind: "resume" }, 20.01)
      .stop(1, 60, 1, 50.01)
      .list();
    const { sessions, report } = buildSessions(ev, T0 + 2 * HOUR);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].interruptions).toBe(1);
    expect(sessions[0].activeMs).toBeCloseTo(50 * MINUTE, -2);
    expect(report.clock.adjustments).toBe(0);
  });

  it("splits a session at a long sleep and marks the rest as resumed", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 30, { kind: "suspend" })
      .add(1, 30 + 180, { kind: "resume" }, 30.01)
      .list();
    ev.push({
      kind: "app.stop",
      appId: 1,
      seq: 99,
      run: 1,
      at: T0 + 240 * MINUTE,
      mono: 60.01 * MINUTE,
    });
    const { sessions } = buildSessions(ev, T0 + 6 * HOUR);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({
      endReason: "suspend",
      end: T0 + 30 * MINUTE,
      resumed: false,
    });
    expect(sessions[1]).toMatchObject({ resumed: true, start: T0 + 210 * MINUTE });
    expect(sessions[1].activeMs).toBeCloseTo(30 * MINUTE, -2);
  });

  it("continues a session when the app is seen again soon after a restart", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 35, { kind: "checkpoint" })
      .add(1, 40, { kind: "checkpoint" })
      .start(2, 45, 1, undefined, true)
      .stop(2, 60, 1)
      .list();
    const { sessions, report } = buildSessions(ev, T0 + 2 * HOUR, {}, 2);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ activeMs: 60 * MINUTE, endReason: "stop" });
    expect(sessions[0].uncertainMs).toBeGreaterThanOrEqual(5 * MINUTE);
    expect(report.recovered).toBe(0);
  });

  it("closes a session at the last sign of life if the app never returns", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 40, { kind: "checkpoint" })
      .add(2, 120, active)
      .list();
    const { sessions, report } = buildSessions(ev, T0 + 3 * HOUR, {}, 2);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      end: T0 + 40 * MINUTE,
      activeMs: 40 * MINUTE,
      endReason: "recovered",
    });
    expect(sessions[0].flags.endUncertain).toBe(true);
    expect(report.recovered).toBe(1);
  });

  it("ends a recovered session at a stop seen within the recovery gap", () => {
    const ev = events().start(1, 0).add(1, 30, { kind: "checkpoint" }).stop(2, 36).list();
    const [s] = buildSessions(ev, T0 + HOUR, {}, 2).sessions;
    expect(s).toMatchObject({ end: T0 + 36 * MINUTE, endReason: "stop", activeMs: 36 * MINUTE });
  });

  it("ends the sessions at a pause, and weighs what it cut as one play", () => {
    const cut = (to: number, after: number) =>
      events()
        .start(1, 0)
        .add(1, 3, { kind: "run.stop", paused: true })
        .start(2, to)
        .stop(2, to + after)
        .list();
    const read = (ev: ReturnType<typeof cut>) => buildSessions(ev, T0 + 2 * HOUR, {}, 2);
    const minutes = (ev: ReturnType<typeof cut>) =>
      read(ev).sessions.map((s) => s.activeMs / MINUTE);
    expect([minutes(cut(4, 4)), minutes(cut(13, 4)), minutes(cut(4, 1))]).toEqual([
      [3, 4],
      [3, 4],
      [],
    ]);
    expect(minutes(cut(14, 20))).toEqual([20]);
    // Cut out of the log, the first would leave the second alone.
    expect(read(cut(4, 4)).spans).toEqual([
      [1, 1],
      [1, 3],
    ]);
  });

  function sleptBetween(parts: readonly number[]) {
    const ev = events().start(1, 0);
    let played = 0;
    for (const [i, part] of parts.entries()) {
      const asleep = i * 8 * 60;
      if (i > 0) ev.add(1, asleep + played, { kind: "resume" }, played);
      played += part;
      ev.add(1, asleep + played, { kind: "suspend" }, played);
    }
    return ev.stop(1, (parts.length - 1) * 8 * 60 + played, 1, played);
  }
  const minutesOf = (ev: ReturnType<typeof events>, appId = 1) =>
    buildSessions(ev.list(), T0 + 30 * HOUR)
      .sessions.filter((s) => s.appId === appId)
      .map((s) => s.activeMs / MINUTE);

  it.each([
    [
      [30, 4],
      [30, 4],
    ],
    [
      [4, 4, 4],
      [4, 4, 4],
    ],
    [[2, 2], []],
    [
      [30, 0, 4],
      [30, 4],
    ],
  ])("weighs the parts %j of a play that long sleeps cut as one", (parts, kept) => {
    expect(minutesOf(sleptBetween(parts))).toEqual(kept);
  });

  it("weighs each of two games that wake together by its own play", () => {
    const ev = events()
      .start(1, 0, 1)
      .start(1, 28, 2)
      .add(1, 30, { kind: "suspend" })
      .add(1, 510, { kind: "resume" }, 30)
      .stop(1, 512, 2, 32)
      .stop(1, 514, 1, 34);
    expect([minutesOf(ev, 1), minutesOf(ev, 2)]).toEqual([[30, 4], []]);
  });

  it("weighs a play that a pause and a long sleep cut as one", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 3, { kind: "run.stop", paused: true })
      .start(2, 4)
      .add(2, 5, { kind: "suspend" })
      .add(2, 485, { kind: "resume" }, 5)
      .stop(2, 488, 1, 8);
    expect(minutesOf(ev)).toEqual([3, 1, 3]);
    expect(buildSessions(ev.list(), T0 + 30 * HOUR).spans.map(([first]) => first)).toEqual([
      1, 1, 1,
    ]);
  });

  it("leaves out a short play of its own after one that a long sleep cut", () => {
    const ev = sleptBetween([30, 4]).start(1, 600, 1).stop(1, 603, 1);
    expect(minutesOf(ev)).toEqual([30, 4]);
  });

  it("reconciles an older run's sessions before the new run sees anything", () => {
    const ev = events().start(1, 0).add(1, 30, { kind: "checkpoint" }).list();
    const { sessions, open } = buildSessions(ev, T0 + 31 * MINUTE, {}, 2);
    expect(open).toEqual([]);
    expect(sessions[0]).toMatchObject({ endReason: "recovered", end: T0 + 30 * MINUTE });
  });

  it("marks a snapshot start as uncertain", () => {
    const ev = events().start(1, 0, 1, "A", true).list();
    const { open } = buildSessions(ev, T0 + 10 * MINUTE, {}, 1);
    expect(open[0].flags.startUncertain).toBe(true);
  });

  it("ignores a forward wall clock jump inside a run", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .add(1, 65, { kind: "checkpoint" }, 5)
      .stop(1, 120, 1, 60)
      .list();
    const { sessions, report } = buildSessions(ev, T0 + 5 * HOUR);
    expect(sessions[0].activeMs).toBe(60 * MINUTE);
    expect(sessions[0].flags.clockAdjusted).toBe(true);
    expect(report.clock.adjustments).toBe(1);
  });

  it("never produces negative durations when the clock goes backwards", () => {
    const ev = events()
      .start(1, 0)
      .add(1, -90, { kind: "checkpoint" }, 10)
      .stop(1, -60, 1, 40)
      .list();
    const [s] = buildSessions(ev, T0 + HOUR).sessions;
    expect(s.activeMs).toBe(40 * MINUTE);
    expect(s.end).toBeGreaterThan(s.start);
  });

  it("keeps the timeline monotone across runs when the clock went back", () => {
    const ev = events().start(1, 0).stop(1, 30).start(2, -100, 2).stop(2, -70, 2).list();
    const { timed, clock } = normalizeTimes(ev);
    for (let i = 1; i < timed.length; i++)
      expect(timed[i].t).toBeGreaterThanOrEqual(timed[i - 1].t);
    expect(clock.adjustments).toBe(1);
    const { sessions } = buildSessions(ev, T0 + HOUR);
    expect(sessions.map((s) => s.activeMs)).toEqual([30 * MINUTE, 30 * MINUTE]);
  });

  it("honors an explicit clock.jump signal", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 61, { kind: "clock.jump", deltaMs: 60 * MINUTE }, 1)
      .stop(1, 90, 1, 30)
      .list();
    const [s] = buildSessions(ev, T0 + 3 * HOUR).sessions;
    expect(s.activeMs).toBe(30 * MINUTE);
  });

  it("gives the same result for the same events in any input order", () => {
    const ev = events()
      .start(1, 0)
      .add(1, 0, active)
      .stop(1, 30)
      .start(1, 31)
      .stop(1, 80)
      .start(2, 200, 2)
      .stop(2, 260, 2)
      .list();
    const a = buildSessions(ev, T0 + 10 * HOUR);
    const b = buildSessions([...ev].reverse(), T0 + 10 * HOUR);
    expect(b).toEqual(a);
  });
});
