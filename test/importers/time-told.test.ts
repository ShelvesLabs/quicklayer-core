import { describe, expect, it } from "vitest";
import type { Engine } from "../../src/engine/engine";
import {
  checkImport,
  type ImportCheck,
  type ImportDone,
  type StayedOutReason,
  storeImport,
} from "../../src/importers/index";
import { HOUR, MINUTE } from "../../src/shared/time";
import { ACCOUNT, engineWith, file, imported, type Play, play, reading } from "./kit";

const checked = async (engine: Engine, text: string) =>
  (await checkImport(engine, await reading(text))) as ImportCheck;

const stored = async (engine: Engine, check: ImportCheck) =>
  (await storeImport(engine, check)) as ImportDone;

const out = (from: ImportCheck | ImportDone, reason: StayedOutReason) =>
  from.stayedOut.find((left) => left.reason === reason);

/** The time the history holds of a game, whole sessions and daily totals alike. */
function heldMs(engine: Engine, appId: number): number {
  const view = engine.historyView()?.view;
  const records = [...(view?.sessions ?? []), ...(view?.daily ?? [])];
  return records.filter((r) => r.appId === appId).reduce((sum, r) => sum + r.activeMs, 0);
}

const long = (id: string, daysAgo: number, hours: number) =>
  play(id, daysAgo * 24, { minutes: hours * 60 });

describe("the time a check tells", () => {
  it.each([13, 20, 24])("says a session of %i hours goes in at twelve", async (hours) => {
    const { engine } = await engineWith();
    const check = await checked(engine, file([long("a", 3, hours)]));
    const cut = (hours - 12) * HOUR;
    expect(check.games[0]).toMatchObject({ fileMs: hours * HOUR, sessions: 1 });
    expect(check.games[0].time).toEqual({ added: 12 * HOUR, existing: 0, doubtful: 0, out: cut });
    expect(out(check, "capped")).toEqual({ reason: "capped", count: 1, activeMs: cut });
    const done = await stored(engine, check);
    expect(heldMs(engine, 1)).toBe(check.time.added);
    expect(out(done, "capped")).toEqual({ reason: "capped", count: 1, activeMs: cut });
  });

  it("counts every session cut and all the time cut from them", async () => {
    const { engine } = await engineWith();
    const plays = Array.from({ length: 10 }, (_, i) => long(`s${i}`, i + 2, 16));
    const check = await checked(engine, file([...plays, play("short", 6)]));
    expect(check.sessions).toEqual({ added: 11, existing: 0, doubtful: 0 });
    expect(check.time).toEqual({
      added: 120 * HOUR + 50 * MINUTE,
      existing: 0,
      doubtful: 0,
      out: 40 * HOUR,
    });
    expect(out(check, "capped")).toEqual({ reason: "capped", count: 10, activeMs: 40 * HOUR });
    await stored(engine, check);
    expect(heldMs(engine, 1)).toBe(check.time.added);
  });

  it("tells the time of what is older than the history keeps", async () => {
    const { engine } = await engineWith();
    const twice = (day: number): Play[] => [
      play(`m${day}`, day * 24 + 14, { minutes: 30 }),
      play(`n${day}`, day * 24 + 4, { minutes: 30 }),
    ];
    const years = Array.from({ length: 1095 }, (_, i) => twice(i + 1)).flat();
    const check = await checked(engine, file(years));
    const old = out(check, "too-old");
    expect(old?.count).toBeGreaterThan(700);
    expect(old?.activeMs).toBe((old?.count ?? 0) * 30 * MINUTE);
    expect(check.time.added).toBe(check.sessions.added * 30 * MINUTE);
    expect(check.time.out).toBe(old?.activeMs);
    expect(check.games[0].fileMs).toBe(1095 * HOUR);
    await stored(engine, check);
    expect(heldMs(engine, 1)).toBe(check.time.added);
  });

  it("adds up to the file's time for every game", async () => {
    const { engine } = await engineWith();
    await imported(engine, file([play("a", 100), play("d", 70, { game: "road" })]));
    const check = await checked(
      engine,
      file([
        play("a", 100),
        play("b", 90),
        long("c", 2, 15),
        play("d", 70, { game: "road" }),
        play("old", 24 * 800, { game: "road" }),
        play("ahead", -2, { game: "road" }),
      ]),
    );
    for (const game of check.games) {
      const { added, existing, doubtful, out: left } = game.time;
      expect(added + existing + doubtful + left).toBe(game.fileMs);
    }
    expect(check.games.map((game) => game.time)).toEqual([
      { added: 50 * MINUTE + 12 * HOUR, existing: 50 * MINUTE, doubtful: 0, out: 3 * HOUR },
      { added: 0, existing: 50 * MINUTE, doubtful: 0, out: 100 * MINUTE },
    ]);
    expect(check.time).toEqual({
      added: 50 * MINUTE + 12 * HOUR,
      existing: 100 * MINUTE,
      doubtful: 0,
      out: 3 * HOUR + 100 * MINUTE,
    });
  });

  it("tells the time of a session in doubt apart from what goes in", async () => {
    const { engine } = await engineWith();
    await engine.importPlan({
      origin: "elsewhere",
      sessions: [
        {
          id: "e",
          appId: 1,
          account: ACCOUNT,
          start: Date.parse("2026-10-14T10:00:00Z"),
          end: Date.parse("2026-10-14T10:30:00Z"),
          activeMs: 30 * MINUTE,
        },
      ],
      days: [],
      totals: [],
      leftOut: [],
    });
    const crossing = { game: "moss", began: Date.parse("2026-10-14T10:10:00Z"), minutes: 40 };
    const check = await checked(engine, file([{ id: "x", ...crossing }, play("b", 90)]));
    expect(check.games[0].counts).toEqual({ added: 1, existing: 0, doubtful: 1 });
    expect(check.games[0].time).toEqual({
      added: 50 * MINUTE,
      existing: 0,
      doubtful: 40 * MINUTE,
      out: 0,
    });
  });
});

describe("the rounding between two sessions in a row", () => {
  it("is counted with the time it takes off", async () => {
    const { engine } = await engineWith();
    const began = Date.parse("2026-10-14T10:00:00Z");
    const check = await checked(
      engine,
      file([
        { id: "a", game: "moss", began, minutes: 30 },
        { id: "b", game: "moss", began: began + 30 * MINUTE - 1500, minutes: 20 },
        { id: "c", game: "moss", began: began + 50 * MINUTE - 1500 - 400, minutes: 10 },
      ]),
    );
    expect(out(check, "rounding")).toEqual({ reason: "rounding", count: 2, activeMs: 1900 });
    expect(check.games[0].fileMs).toBe(60 * MINUTE - 1900);
    expect(check.time.added).toBe(60 * MINUTE - 1900);
  });

  it("is not told where no session ends past the next", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, file([play("a", 30), play("b", 20)]));
    expect(out(check, "rounding")).toBeUndefined();
    expect(out(check, "capped")).toBeUndefined();
    expect(check.time.out).toBe(0);
    expect(check.time.added).toBe(100 * MINUTE);
  });
});
