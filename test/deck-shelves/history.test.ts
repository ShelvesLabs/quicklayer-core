import type { HistoryResult, PeriodQuery, RankEntry } from "@deck-shelves/api";
import { describe, expect, it } from "vitest";
import { HISTORY_METRICS, historyProvider } from "../../src/deck-shelves/history";
import type { Engine } from "../../src/engine/engine";
import { DAY } from "../../src/shared/time";
import { T0 } from "../helpers";
import { weekOfPlay } from "./week";

const ALL = HISTORY_METRICS.map((m) => m.id);

const period = (over: Partial<PeriodQuery> = {}): PeriodQuery => ({
  from: T0 - 2 * DAY,
  to: T0,
  timeZone: "UTC",
  metrics: ALL,
  scope: "device",
  ...over,
});

async function ask(engine: Engine, query: PeriodQuery, signal = new AbortController().signal) {
  const answers = await historyProvider(engine).resolve(query, signal);
  return new Map(answers.map((a) => [a.id, a]));
}

const answered = (answers: Map<string, HistoryResult>, name: string) =>
  answers.get(`quicklayer.${name}`)?.value;

describe("the Deck Shelves history provider", () => {
  it("declares every metric under its own id, for both scopes", () => {
    expect(new Set(ALL).size).toBe(ALL.length);
    for (const each of HISTORY_METRICS) {
      expect(each.id.startsWith("quicklayer.")).toBe(true);
      expect(each.scopes).toEqual(["signed-in", "device"]);
    }
  });

  it("counts a covered period whole, in one call for every metric", async () => {
    const { engine } = await weekOfPlay();
    const query = period();
    const answers = await ask(engine, query);
    expect([...answers.keys()]).toEqual(ALL);
    const view = engine.historyView()?.view;
    const played = [...(view?.sessions ?? []), ...(view?.open ?? [])].filter(
      (s) => s.start >= query.from && s.start < query.to,
    );
    for (const answer of answers.values()) {
      expect(answer).toMatchObject({ status: "known", provenance: "QuickLayer" });
      expect(answer.covered).toEqual([{ from: query.from, to: query.to }]);
    }
    expect(played.length).toBeGreaterThan(0);
    expect(answered(answers, "sessions")).toBe(played.length);
    expect(answered(answers, "devices")).toBe(1);
    const hours = answered(answers, "hourOfDay") as readonly { value: number }[];
    expect(hours).toHaveLength(24);
    expect(hours.reduce((n, h) => n + h.value, 0)).toBe(played.length);
    const top = answered(answers, "topGames") as readonly RankEntry[];
    expect(top.map((t) => t.position)).toEqual(top.map((_, at) => at + 1));
  });

  it("answers part of a period the history only partly covers", async () => {
    const { engine } = await weekOfPlay();
    const query = period({ from: T0 - 3000 * DAY, to: T0 + DAY });
    const sessions = (await ask(engine, query)).get("quicklayer.sessions");
    expect(sessions?.status).toBe("partial");
    const [covered] = sessions?.covered ?? [];
    expect(covered?.from).toBeGreaterThan(query.from);
    expect(covered?.to).toBe(T0);
  });

  it("knows nothing of a period before the history, rather than zero", async () => {
    const { engine } = await weekOfPlay();
    const answers = await ask(engine, period({ from: T0 - 3000 * DAY, to: T0 - 2900 * DAY }));
    for (const answer of answers.values()) {
      expect(answer.status).toBe("unknown");
      expect(answer.value).toBeUndefined();
    }
  });

  it("has nothing for the signed-in account when nobody is signed in", async () => {
    const { engine } = await weekOfPlay();
    const answers = await ask(engine, period({ scope: "signed-in" }));
    expect([...answers.values()].every((a) => a.status === "unavailable")).toBe(true);
  });

  it("counts the hours of the query's own zone", async () => {
    const { engine } = await weekOfPlay();
    const hours = async (timeZone: string) =>
      (
        answered(await ask(engine, period({ timeZone })), "hourOfDay") as readonly {
          value: number;
        }[]
      ).map((h) => h.value);
    const utc = await hours("UTC");
    const east = await hours("Etc/GMT-3");
    expect(utc.some((n) => n > 0)).toBe(true);
    expect(utc.map((_, hour) => east[(hour + 3) % 24])).toEqual(utc);
  });

  it("fails each metric for a time zone the runtime does not know", async () => {
    const { engine } = await weekOfPlay();
    const answers = await ask(engine, period({ timeZone: "Nowhere/Else" }));
    expect([...answers.values()].every((a) => a.status === "error")).toBe(true);
  });

  it("answers nothing once the query is aborted", async () => {
    const { engine } = await weekOfPlay();
    const aborted = new AbortController();
    aborted.abort();
    expect((await ask(engine, period(), aborted.signal)).size).toBe(0);
  });

  it("tells when the history changes", async () => {
    const { engine, time } = await weekOfPlay();
    let changes = 0;
    const stop = historyProvider(engine).subscribe?.(() => changes++);
    time.advance(60 * 60_000);
    await engine.purge();
    expect(changes).toBeGreaterThan(0);
    stop?.();
  });
});
