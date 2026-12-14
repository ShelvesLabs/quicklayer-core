import { explain } from "../../src/explanation/explain";
import { describe, expect, it } from "vitest";
import {
  aggregate,
  cardType,
  DEFAULT_RANKER_OPTIONS,
  DEFAULT_WEIGHTS,
  rank,
  score,
  scoreParts,
} from "../../src/ranking/ranker";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { T0 } from "../helpers";

let seq = 1;
function session(
  appId: number,
  daysAgo: number,
  minutes: number,
  extra: Partial<Session> = {},
): Session {
  const start = T0 - daysAgo * DAY;
  const id = `${appId}@${seq++}`;
  return {
    id,
    appId,
    name: extra.name ?? `Game ${appId}`,
    start,
    end: start + minutes * MINUTE,
    activeMs: minutes * MINUTE,
    idleMs: 0,
    uncertainMs: 0,
    interruptions: 0,
    restarts: 0,
    resumed: false,
    endReason: "stop",
    flags: {},
    firstSeq: seq,
    lastSeq: seq,
    originSeq: seq,
    ...extra,
  };
}

function open(appId: number, minutes: number, extra: Partial<Session> = {}): Session {
  return {
    ...session(appId, 0, 0, extra),
    start: T0 - minutes * MINUTE,
    end: T0,
    activeMs: minutes * MINUTE,
    endReason: "open",
    ...extra,
  };
}

const sorted = (list: Session[]) => [...list].sort((a, b) => a.start - b.start);

describe("ranker", () => {
  it("counts sessions, days and capped time per game over 7 and 30 days", () => {
    const list = sorted([
      session(1, 1, 60),
      session(1, 1.1, 30),
      session(1, 3, 300),
      session(1, 12, 60),
      session(1, 40, 60),
    ]);
    const [g] = aggregate(list, T0);
    expect(g).toMatchObject({ appId: 1, sessions7: 3, sessions30: 4, days7: 2, days30: 3 });
    expect(g.activeMs7).toBe(90 * MINUTE + 4 * HOUR);
    expect(g.longestMs30).toBe(300 * MINUTE);
  });

  it("counts continuity when the game is picked up again soon after", () => {
    const list = sorted([
      session(1, 5, 60),
      session(1, 4, 60),
      session(1, 3, 60),
      session(1, 0.5, 60, { resumed: true }),
    ]);
    expect(aggregate(list, T0)[0].resumes7).toBe(3);
  });

  it("bounds the number of games looked at", () => {
    const list = sorted(Array.from({ length: 50 }, (_, i) => session(100 + i, i * 0.1, 30)));
    expect(aggregate(list, T0, { maxGames: 10 })).toHaveLength(10);
  });

  it("normalizes the weights and stays within 0..1", () => {
    const parts = { recency: 1, repeatDays: 1, duration: 1, continuity: 1 };
    expect(score(parts, DEFAULT_WEIGHTS)).toBeCloseTo(1);
    expect(score(parts, { recency: 4, repeatDays: 3, duration: 2, continuity: 1 })).toBeCloseTo(1);
    expect(
      score({ recency: 1, repeatDays: 0, duration: 0, continuity: 0 }, DEFAULT_WEIGHTS),
    ).toBeCloseTo(0.4);
    expect(score(parts, { recency: 0, repeatDays: 0, duration: 0, continuity: 0 })).toBe(0);
  });

  it("decays recency with a three-day half-life", () => {
    const [g] = aggregate([session(1, 3, 60)], T0 + 60 * MINUTE);
    expect(scoreParts(g, T0 + 3 * DAY + 60 * MINUTE, DEFAULT_RANKER_OPTIONS).recency).toBeCloseTo(
      0.25,
      2,
    );
  });

  const week = sorted([
    session(1, 1, 60, { name: "Alpha" }),
    session(1, 2, 45, { name: "Alpha" }),
    session(1, 4, 50, { name: "Alpha" }),
    session(2, 0.5, 120, { name: "Beta" }),
    session(2, 3, 30, { name: "Beta" }),
    session(3, 5, 200, { name: "Gamma" }),
    session(4, 25, 20, { name: "Delta" }),
  ]);

  it("returns the top three with explanations tied to evidence", () => {
    const result = rank({ sessions: week, open: [], now: T0 });
    expect(result.cards.map((c) => c.appId)).toEqual([1, 2, 3]);
    expect(explain(result.cards[0].evidence, result.cards[0].place)).toBe(
      "Played 3 times this week · about 2.5 h in total",
    );
    expect(result.cards[0].evidence[0]).toEqual({ kind: "sessions-week", count: 3 });
    expect(result.cards.every((c) => c.kind === "context")).toBe(true);
    expect(result.suppressed).toBe(1);
  });

  it("reserves the first card for the current session", () => {
    const result = rank({ sessions: week, open: [open(26, 42, { name: "Zeta" })], now: T0 });
    expect(result.cards.map((c) => c.appId)).toEqual([26, 1, 2, 3]);
    expect(result.cards[0]).toMatchObject({ kind: "current", confidence: "high" });
    expect(explain(result.cards[0].evidence)).toBe("42 min so far");
  });

  it("does not repeat the current game in a context card", () => {
    const result = rank({ sessions: week, open: [open(1, 10, { name: "Alpha" })], now: T0 });
    expect(result.cards.map((c) => c.appId)).toEqual([1, 2, 3]);
    expect(explain(result.cards[0].evidence, result.cards[0].place)).toBe(
      "10 min so far · 4th session this week",
    );
  });

  it("is honest about a current session whose start is unknown", () => {
    const result = rank({
      sessions: [],
      open: [open(26, 30, { flags: { startUncertain: true } })],
      now: T0,
    });
    expect(result.cards[0].confidence).toBe("medium");
    expect(explain(result.cards[0].evidence)).toBe("Started before capture began");
  });

  it("leaves the hidden games out, the running one included", () => {
    const result = rank({ sessions: week, open: [open(26, 42)], now: T0 }, { hidden: [26, 2] });
    expect(result.cards.map((c) => c.appId)).toEqual([1, 3]);
  });

  it("can leave the current session out", () => {
    const result = rank({ sessions: week, open: [open(26, 42)], now: T0 }, { showCurrent: false });
    expect(result.cards.map((c) => c.appId)).toEqual([1, 2, 3]);
  });

  it("deduplicates games with the same name under different ids", () => {
    const list = sorted([
      ...week,
      session(12, 0.2, 90, { name: "ALPHA!" }),
      session(12, 1.2, 90, { name: "ALPHA!" }),
    ]);
    const names = rank({ sessions: list, open: [], now: T0 }).cards.map((c) => c.name);
    expect(new Set(names.map((n) => n?.toLowerCase().replace(/\W/g, ""))).size).toBe(names.length);
  });

  it("stays quiet on thin evidence instead of inventing context", () => {
    const thin = rank({ sessions: [session(1, 3, 6), session(2, 20, 10)], open: [], now: T0 });
    expect(thin).toMatchObject({ cards: [], empty: "thin-evidence", suppressed: 2 });
    expect(rank({ sessions: [], open: [], now: T0 })).toMatchObject({
      cards: [],
      empty: "no-data",
    });
  });

  it("accepts one long session as enough evidence", () => {
    const result = rank({ sessions: [session(1, 1, 90)], open: [], now: T0 });
    expect(explain(result.cards[0].evidence, result.cards[0].place)).toBe(
      "Played yesterday · about 1.5 h this week",
    );
  });

  it("never returns more than maxCards", () => {
    expect(
      rank({ sessions: week, open: [open(26, 5)], now: T0 }, { maxCards: 2 }).cards,
    ).toHaveLength(2);
    expect(
      rank({ sessions: week, open: [open(26, 5)], now: T0 }, { maxCards: 0 }).cards,
    ).toHaveLength(0);
  });

  it("is deterministic and breaks ties by recency then id", () => {
    const twins = sorted([
      session(24, 2, 60),
      session(24, 3, 60),
      session(25, 2, 60),
      session(25, 3, 60),
    ]);
    const a = rank({ sessions: twins, open: [], now: T0 });
    expect(rank({ sessions: twins, open: [], now: T0 })).toEqual(a);
    expect(a.cards.map((c) => c.appId)).toEqual([24, 25]);
  });

  it("fills six places at most; a smaller maximum is a prefix", () => {
    const seven = sorted(
      Array.from({ length: 7 }, (_, i) => [
        session(100 + i, 1, 40 + i, { name: `Game ${i}` }),
        session(100 + i, 2, 40 + i, { name: `Game ${i}` }),
      ]).flat(),
    );
    const input = { sessions: seven, open: [open(26, 30, { name: "Zeta" })], now: T0 };
    const full = rank(input);
    expect(DEFAULT_RANKER_OPTIONS.maxCards).toBe(6);
    expect(full.cards).toHaveLength(6);
    expect(full.cards[0].kind).toBe("current");
    expect(new Set(full.cards.map((c) => c.appId)).size).toBe(6);
    expect(new Set(full.cards.map((c) => c.name)).size).toBe(6);
    for (const maxCards of [2, 3, 4, 5]) {
      const smaller = rank(input, { maxCards });
      expect(smaller.cards).toEqual(full.cards.slice(0, maxCards));
      expect(smaller.suppressed).toBe(full.suppressed);
    }
  });

  it("types every card by the evidence its words use", () => {
    expect(cardType("current", [{ kind: "current", ms: 60_000, uncertain: false }])).toBe(
      "current",
    );
    expect(
      cardType("context", [
        { kind: "last-played", daysAgo: 1 },
        { kind: "resumed", count: 2 },
      ]),
    ).toBe("resume");
    expect(cardType("context", [{ kind: "sessions-week", count: 3 }])).toBe("streak");
    expect(
      cardType("context", [
        { kind: "last-played", daysAgo: 0 },
        { kind: "days-week", count: 2 },
      ]),
    ).toBe("streak");
    expect(
      cardType("context", [
        { kind: "last-played", daysAgo: 1 },
        { kind: "time-week", ms: 90 * MINUTE },
      ]),
    ).toBe("recent");
    const result = rank({ sessions: week, open: [open(26, 42, { name: "Zeta" })], now: T0 });
    for (const card of result.cards) {
      expect(card.type).toBe(cardType(card.kind, card.evidence));
      expect(card.type).not.toBe("achievement");
    }
    expect(result.cards.map((c) => c.type)).toEqual(["current", "streak", "streak", "recent"]);
  });
});
