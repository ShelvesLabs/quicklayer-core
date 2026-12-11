import { explain } from "../../src/explanation/explain";
import { describe, expect, it } from "vitest";
import { rank } from "../../src/ranking/ranker";
import { buildSessions } from "../../src/sessions/sessions";
import { SEEDS, stream } from "../helpers";

describe("ranking properties", () => {
  it.each(SEEDS)("seed %i: six distinct cards at most, current first, prefixes agree", (seed) => {
    const { events, now, lastRun } = stream(seed, true);
    const built = buildSessions(events, now, {}, lastRun);
    const input = { sessions: built.sessions, open: built.open, now };
    const result = rank(input);
    expect(result.cards.length).toBeLessThanOrEqual(6);
    expect(rank(input, { maxCards: 3 }).cards).toEqual(result.cards.slice(0, 3));
    expect(new Set(result.cards.map((c) => c.appId)).size).toBe(result.cards.length);
    for (const c of result.cards) {
      expect(c.score).toBeGreaterThanOrEqual(0);
      expect(c.score).toBeLessThanOrEqual(1);
      expect(explain(c.evidence, c.place).length).toBeGreaterThan(0);
      expect(c.type).not.toBe("achievement");
    }
    const currentIndex = result.cards.findIndex((c) => c.kind === "current");
    expect(currentIndex === -1 || currentIndex === 0).toBe(true);
    expect(result.cards.length === 0).toBe(result.empty !== undefined);
  });
});
