import type { HistoryResult, PeriodQuery, RankEntry, SeriesPoint } from "@deck-shelves/api";
import { describe, expect, it } from "vitest";
import { HISTORY_METRICS, historyProvider } from "../../src/deck-shelves/history";
import type { Engine } from "../../src/engine/engine";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { GAMES, play } from "../../src/testing/scenarios";
import type { ScriptedEvent } from "../../src/testing/synthetic";
import { T0 } from "../helpers";
import { played, weekOfPlay } from "./week";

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

const today = () => period({ from: T0 - 12 * HOUR });

/** A play measured whole: the first input comes with the start. */
const whole = (game: (typeof GAMES)[keyof typeof GAMES], startMs: number, minutes: number) =>
  play(game, startMs, minutes).map((e) =>
    e.signal.kind === "idle" ? { ...e, offsetMs: startMs } : e,
  );

/** An engine whose history holds these signals, as if captured before it started. */
const playing = (...signals: ScriptedEvent[]) =>
  played({ id: "test", description: "", history: [signals], live: [] });

const confidences = async (engine: Engine) =>
  new Set([...(await ask(engine, today())).values()].map((a) => a.confidence));

describe("the Deck Shelves history provider", () => {
  it("declares every metric under its own id, for both scopes", () => {
    expect(new Set(ALL).size).toBe(ALL.length);
    for (const each of HISTORY_METRICS) {
      expect(each.id.startsWith("quicklayer.")).toBe(true);
      expect(each.scopes).toEqual(["signed-in", "device"]);
    }
  });

  it("gives every metric its meaning, the most played games too", () => {
    expect(HISTORY_METRICS.map((m) => m.semantic)).toEqual(
      ALL.map((id) => id.replace("quicklayer.", "play.")),
    );
    expect(HISTORY_METRICS.find((m) => m.id === "quicklayer.topGames")?.semantic).toBe(
      "play.topGames",
    );
  });

  it("tells the longest and the average session of the period", async () => {
    const { engine } = await weekOfPlay();
    const query = period();
    const answers = await ask(engine, query);
    const view = engine.historyView()?.view;
    const inside = [...(view?.sessions ?? []), ...(view?.open ?? [])].filter(
      (s) => s.start >= query.from && s.start < query.to,
    );
    const longest = Math.max(...inside.map((s) => s.activeMs));
    expect(answered(answers, "longestSession")).toBe(Math.round(longest / MINUTE));
    const time = answers.get("quicklayer.activeTime")?.value as number;
    expect(answered(answers, "averageSession")).toBe(Math.round(time / inside.length));
  });

  it("has no longest or average session for a covered period without play", async () => {
    const { engine } = await weekOfPlay();
    const view = engine.historyView()?.view;
    const starts = [...(view?.sessions ?? []), ...(view?.open ?? [])].map((s) => s.start);
    const answers = await ask(engine, period({ from: Math.max(...starts) + 1, to: T0 }));
    expect(answered(answers, "sessions")).toBe(0);
    for (const name of ["longestSession", "averageSession"]) {
      expect(answers.get(`quicklayer.${name}`)).toMatchObject({ status: "unknown" });
      expect(answered(answers, name)).toBeUndefined();
    }
  });

  it("takes a day's longest session from its total", async () => {
    const { engine } = await weekOfPlay();
    const before = answered(await ask(engine, period()), "longestSession") as number;
    const start = T0 - 30 * HOUR;
    const day = Math.floor(start / DAY);
    const total = { appId: 2, day, start, end: start + 9 * HOUR, activeMs: 8 * HOUR, sessions: 2 };
    await engine.importPlan({
      origin: "elsewhere",
      sessions: [],
      days: [total],
      totals: [],
      leftOut: [],
    });
    expect(before).toBeLessThan(240);
    expect(answered(await ask(engine, period()), "longestSession")).toBe(240);
  });

  it("splits the time by the local months the period touches, the empty ones as zero", async () => {
    const { engine } = await weekOfPlay();
    const query = period({ from: Date.UTC(2026, 7, 20), to: T0, timeZone: "America/Sao_Paulo" });
    const answers = await ask(engine, query);
    const points = answered(answers, "monthlyTime") as readonly SeriesPoint[];
    const [covered] = answers.get("quicklayer.monthlyTime")?.covered ?? [];
    expect(points.length).toBeGreaterThan(1);
    expect(points[0]?.from).toBe(covered?.from);
    expect(points.at(-1)?.to).toBe(covered?.to);
    for (const [at, p] of points.slice(1).entries()) expect(p.from).toBe(points[at]?.to);
    for (const p of points.slice(1)) expect(new Date(p.from).getUTCHours()).toBe(3);
    const sum = points.reduce((n, p) => n + p.value, 0);
    expect(Math.abs(sum - (answered(answers, "activeTime") as number))).toBeLessThanOrEqual(1);
    expect(points.some((p) => p.value === 0)).toBe(points.length > 2);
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

  it("counts the devices played on, not the sources an import brought", async () => {
    const { engine } = await weekOfPlay();
    const start = T0 - 30 * HOUR;
    const brought = { appId: 1, start, end: start + HOUR, activeMs: HOUR };
    const day = { appId: 2, day: 0, start, end: start + HOUR, activeMs: HOUR, sessions: 1 };
    const plan = { origin: "elsewhere", days: [], totals: [], leftOut: [] };
    await engine.importPlan({ ...plan, sessions: [brought] });
    await engine.importPlan({
      ...plan,
      origin: "another",
      sessions: [],
      days: [{ ...day, day: Math.floor(start / DAY) }],
    });
    const view = engine.historyView()?.view;
    expect(view?.sessions.filter((s) => s.origin)).toHaveLength(1);
    expect(view?.daily.filter((d) => d.origin)).toHaveLength(1);
    expect(answered(await ask(engine, period()), "devices")).toBe(1);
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

  it("counts time two games shared once, as the statistics page does", async () => {
    const { engine } = await playing(
      ...whole(GAMES.starfall, -3 * HOUR, 60),
      ...whole(GAMES.moss, -150 * MINUTE, 60),
    );
    const page = engine.summary("today");
    expect(page).toMatchObject({ activeMs: 90 * MINUTE, overlapMs: 30 * MINUTE });
    expect(answered(await ask(engine, today()), "activeTime")).toBe(page.activeMs / MINUTE);
    expect(page.quality).toBe("estimated");
    expect(await confidences(engine)).toEqual(new Set(["estimated"]));
  });

  it("calls a period observed only when every session was", async () => {
    const { engine } = await playing(...whole(GAMES.starfall, -3 * HOUR, 60));
    expect(engine.summary("today").quality).toBe("exact");
    expect(await confidences(engine)).toEqual(new Set(["observed"]));
  });

  it("estimates a period with a session of uncertain time", async () => {
    const [start, ...rest] = whole(GAMES.starfall, -3 * HOUR, 60);
    const { engine } = await playing(
      { ...start, signal: { kind: "app.start", appId: GAMES.starfall.appId, snapshot: true } },
      ...rest,
    );
    expect(engine.summary("today").quality).toBe("estimated");
    expect(await confidences(engine)).toEqual(new Set(["estimated"]));
  });

  it("estimates a period with a time the user set by hand", async () => {
    const { engine } = await playing(...whole(GAMES.starfall, -3 * HOUR, 60));
    const [session] = engine.historyView()?.view.sessions ?? [];
    expect(await engine.correct(session?.id ?? "", 45 * MINUTE)).toBe(true);
    const answers = await ask(engine, today());
    expect(answered(answers, "activeTime")).toBe(45);
    expect(await confidences(engine)).toEqual(new Set(["estimated"]));
  });
});
