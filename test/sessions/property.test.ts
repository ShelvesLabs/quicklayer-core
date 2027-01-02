import { describe, expect, it } from "vitest";
import { buildSessions, DEFAULT_BUILDER_OPTIONS, type Session } from "../../src/sessions/sessions";
import { rng, SEEDS, stream } from "../helpers";

function checkInvariants(sessions: readonly Session[]): void {
  expect(new Set(sessions.map((s) => s.id)).size).toBe(sessions.length);
  for (const s of sessions) checkSession(s);
  checkNoOverlap(sessions);
}

function checkSession(s: Session): void {
  expect(s.end).toBeGreaterThanOrEqual(s.start);
  expect(s.activeMs).toBeGreaterThanOrEqual(0);
  expect(s.idleMs).toBeGreaterThanOrEqual(0);
  expect(s.uncertainMs).toBeLessThanOrEqual(s.activeMs);
  expect(s.activeMs).toBeLessThanOrEqual(DEFAULT_BUILDER_OPTIONS.maxSessionMs);
  expect(s.activeMs + s.idleMs).toBeLessThanOrEqual(s.end - s.start + 1);
}

/** Sessions of one game never overlap. */
function checkNoOverlap(sessions: readonly Session[]): void {
  const byApp = new Map<number, Session[]>();
  for (const s of sessions) byApp.set(s.appId, [...(byApp.get(s.appId) ?? []), s]);
  for (const list of byApp.values()) {
    const ordered = [...list].sort((x, y) => x.start - y.start);
    for (let i = 1; i < ordered.length; i++)
      expect(ordered[i].start).toBeGreaterThanOrEqual(ordered[i - 1].end);
  }
}

describe("sessions properties", () => {
  it.each(SEEDS)("seed %i: sessions are well formed, with and without clock jumps", (seed) => {
    for (const jumps of [false, true]) {
      const { events, now, lastRun } = stream(seed, jumps);
      const built = buildSessions(events, now, {}, lastRun);
      checkInvariants([...built.sessions, ...built.open]);
      const whole = built.sessions.filter((s) => !s.resumed && s.endReason !== "suspend");
      expect(whole.every((s) => s.activeMs >= DEFAULT_BUILDER_OPTIONS.minSessionMs)).toBe(true);
    }
  });

  it.each(SEEDS.slice(0, 20))("seed %i: the result does not depend on input order", (seed) => {
    const { events, now, lastRun } = stream(seed, true);
    const shuffled = [...events].sort(() => rng(seed)() - 0.5);
    expect(buildSessions(shuffled, now, {}, lastRun)).toEqual(
      buildSessions(events, now, {}, lastRun),
    );
  });
});
