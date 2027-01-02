import { describe as group, expect, it } from "vitest";
import { describe, describeCurrent, explain, formatDuration } from "../../src/explanation/explain";
import { REASONS_EN_US } from "../../src/explanation/en-us";
import { REASONS_PT_BR } from "../../src/explanation/pt-br";
import { translator } from "../../src/i18n/translate";
import { HOUR, MINUTE } from "../../src/shared/time";

group("explanation", () => {
  it("formats durations", () => {
    expect([
      formatDuration(30_000),
      formatDuration(42 * MINUTE),
      formatDuration(95 * MINUTE),
      formatDuration(12.4 * HOUR),
    ]).toEqual(["under a minute", "42 min", "1.5 h", "12 h"]);
  });

  it("describes each kind of evidence", () => {
    expect(describe({ kind: "sessions-week", count: 2 })).toBe("Played twice this week");
    expect(describe({ kind: "last-played", daysAgo: 0 })).toBe("Played today");
    expect(describe({ kind: "last-played", daysAgo: 4 })).toBe("Played 4 days ago");
    expect(describe({ kind: "resumed", count: 3 })).toBe("picked up again 3 times");
    expect(describe({ kind: "days-week", count: 2 })).toBe("on 2 days this week");
    expect(describe({ kind: "current", ms: 20 * MINUTE, uncertain: true })).toBe(
      "About 20 min so far",
    );
  });

  it("never says about before under a minute", () => {
    const pt = translator(REASONS_PT_BR, REASONS_EN_US);
    for (const uncertain of [true, false]) {
      const just = { kind: "current", ms: 30_000, uncertain } as const;
      expect([describe(just), describe(just, pt)]).toEqual([
        "Under a minute so far",
        "Menos de um minuto até agora",
      ]);
    }
    expect(describeCurrent(MINUTE, true)).toBe("About 1 min so far");
  });

  it("joins a card's facts and avoids repeating the week", () => {
    expect(
      explain([
        { kind: "last-played", daysAgo: 1 },
        { kind: "time-week", ms: 2 * HOUR },
      ]),
    ).toBe("Played yesterday · about 2 h this week");
    expect(
      explain([
        { kind: "sessions-week", count: 3 },
        { kind: "time-week", ms: 2.5 * HOUR },
      ]),
    ).toBe("Played 3 times this week · about 2.5 h in total");
  });

  it("adds the session's place in the week from the second session on", () => {
    const current = { kind: "current", ms: 10 * MINUTE, uncertain: false } as const;
    expect(explain([current], 1)).toBe("10 min so far");
    const places = [2, 3, 4, 11, 12, 13, 21, 22, 23];
    const ordinals = ["2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd"];
    expect(places.map((n) => explain([current], n))).toEqual(
      ordinals.map((o) => `10 min so far · ${o} session this week`),
    );
    expect(explain([{ kind: "current", ms: null, uncertain: true }], 1)).toBe(
      "Started before capture began",
    );
  });

  it("gives the same facts in Portuguese through the catalog", () => {
    const pt = translator(REASONS_PT_BR, REASONS_EN_US);
    expect(
      [30_000, 42 * MINUTE, 95 * MINUTE, 12.4 * HOUR].map((ms) => formatDuration(ms, pt)),
    ).toEqual(["menos de um minuto", "42 min", "1,5 h", "12 h"]);
    expect(describe({ kind: "sessions-week", count: 2 }, pt)).toBe("Jogou duas vezes esta semana");
    expect(describe({ kind: "last-played", daysAgo: 0 }, pt)).toBe("Jogou hoje");
    expect(describe({ kind: "last-played", daysAgo: 4 }, pt)).toBe("Jogou há 4 dias");
    expect(describe({ kind: "resumed", count: 3 }, pt)).toBe("voltou a jogar 3 vezes");
    expect(describe({ kind: "days-week", count: 2 }, pt)).toBe("em 2 dias esta semana");
    expect(describe({ kind: "current", ms: 20 * MINUTE, uncertain: true }, pt)).toBe(
      "Cerca de 20 min até agora",
    );
    expect(
      explain(
        [
          { kind: "last-played", daysAgo: 1 },
          { kind: "time-week", ms: 2 * HOUR },
        ],
        undefined,
        pt,
      ),
    ).toBe("Jogou ontem · cerca de 2 h esta semana");
    expect(
      explain(
        [
          { kind: "sessions-week", count: 3 },
          { kind: "time-week", ms: 2.5 * HOUR },
        ],
        undefined,
        pt,
      ),
    ).toBe("Jogou 3 vezes esta semana · cerca de 2,5 h no total");
    const current = { kind: "current", ms: 10 * MINUTE, uncertain: false } as const;
    expect(explain([current], 1, pt)).toBe("10 min até agora");
    expect([2, 3, 21].map((n) => explain([current], n, pt))).toEqual([
      "10 min até agora · 2ª sessão esta semana",
      "10 min até agora · 3ª sessão esta semana",
      "10 min até agora · 21ª sessão esta semana",
    ]);
    expect(explain([{ kind: "current", ms: null, uncertain: true }], 1, pt)).toBe(
      "Começou antes do início da captura",
    );
  });
});
