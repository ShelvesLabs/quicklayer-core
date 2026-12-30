import { describe, expect, it } from "vitest";
import type { Engine } from "../../src/engine/engine";
import {
  checkImport,
  type ImportCheck,
  type ImportDone,
  storeImport,
} from "../../src/importers/index";
import { HOUR, MINUTE, SECOND } from "../../src/shared/time";
import { T0 } from "../../src/testing/time";
import { engineWith, file, play, reading } from "./kit";

const RECIFE = "America/Recife";
const NEW_YORK = "America/New_York";

const byClock = (id: string, clock: string, minutes = 50) => ({ id, game: "moss", clock, minutes });
const at = (iso: string) => Date.parse(iso);

describe("a session with only a local time", () => {
  it("is read in the import's time zone, its start and end marked uncertain", async () => {
    const read = await reading(file([byClock("a", "2026-10-01 21:04:05")]), { timeZone: RECIFE });
    expect(read.sessions).toEqual([
      {
        id: "a",
        game: "moss",
        start: at("2026-10-02T00:04:05Z"),
        end: at("2026-10-02T00:54:05Z"),
        activeMs: 50 * MINUTE,
        flags: { startUncertain: true, endUncertain: true },
      },
    ]);
    expect(read.timeZone).toBe(RECIFE);
  });

  it("keeps the fraction of its second, to the millisecond", async () => {
    const read = await reading(file([byClock("a", "2026-10-01T21:04:05.123456789")]), {
      timeZone: RECIFE,
    });
    expect(read.sessions[0].start).toBe(at("2026-10-02T00:04:05.123Z"));
  });

  it("takes the first of an hour the clock went through twice", async () => {
    const read = await reading(file([byClock("a", "2026-11-01 01:30:00")]), { timeZone: NEW_YORK });
    expect(read.sessions[0].start).toBe(at("2026-11-01T05:30:00Z"));
  });

  it("reads an hour the clock jumped over by the clock before the jump", async () => {
    const read = await reading(file([byClock("a", "2026-03-08 02:30:00")]), { timeZone: NEW_YORK });
    expect(read.sessions[0].start).toBe(at("2026-03-08T07:30:00Z"));
  });

  it("is counted in a note that names the zone", async () => {
    const plays = [
      byClock("a", "2026-10-01 21:00:00"),
      byClock("b", "2026-10-02 21:00:00"),
      play("c", 30),
    ];
    const read = await reading(file(plays), { timeZone: RECIFE });
    expect(read.notes).toEqual([{ code: "local-time", count: 2, timeZone: RECIFE }]);
  });

  it.each([
    ["no time zone", undefined],
    ["a zone that is not one", "Mars/Olympus"],
  ])("stays out, counted, with %s to read it in", async (_, timeZone) => {
    const plays = [byClock("a", "2026-10-01 21:00:00"), play("c", 30)];
    const read = await reading(file(plays), { timeZone });
    expect(read.sessions.map((s) => s.id)).toEqual(["c"]);
    expect(read.leftOut).toEqual([{ reason: "unplaced", count: 1 }]);
    expect(read).not.toHaveProperty("timeZone");
    expect(read.notes).toEqual([]);
  });

  it.each(["yesterday", "2026-02-30 10:00:00", "2026-10-01", ""])(
    "is not understood when its time is %j",
    async (clock) => {
      const read = await reading(file([byClock("a", clock)]), { timeZone: RECIFE });
      expect(read.sessions).toEqual([]);
      expect(read.leftOut).toEqual([{ reason: "malformed", count: 1 }]);
    },
  );

  it("is a plain instant when its time names its own zone", async () => {
    const read = await reading(file([byClock("a", "2026-10-01T21:04:05-03:00")]));
    expect(read.sessions[0]).toMatchObject({ start: at("2026-10-02T00:04:05Z") });
    expect(read.sessions[0]).not.toHaveProperty("flags");
    expect(read).not.toHaveProperty("timeZone");
  });

  it("leaves a session that has its instant as the file gives it", async () => {
    const read = await reading(file([{ ...play("a", 30), clock: "2026-01-01 00:00:00" }]), {
      timeZone: RECIFE,
    });
    expect(read.sessions[0]).toMatchObject({ start: T0 - 30 * HOUR });
    expect(read.sessions[0]).not.toHaveProperty("flags");
    expect(read.notes).toEqual([]);
  });
});

describe("storing a file read by a time zone", () => {
  const text = file([byClock("a", "2026-10-01 21:00:00")]);
  const checked = async (engine: Engine) =>
    (await checkImport(engine, await reading(text, { timeZone: RECIFE }))) as ImportCheck;

  it("keeps the zone first, then writes", async () => {
    const { engine } = await engineWith();
    const kept: string[] = [];
    const keepTimeZone = async (zone: string) => {
      kept.push(`${zone} with ${engine.historyView()?.view.sessions.length} here`);
      return true;
    };
    const done = (await storeImport(engine, await checked(engine), { keepTimeZone })) as ImportDone;
    expect(kept).toEqual([`${RECIFE} with 0 here`]);
    expect(done.report.sessions).toBe(1);
    expect(engine.historyView()?.view.sessions[0].flags).toEqual({
      startUncertain: true,
      endUncertain: true,
    });
  });

  it.each([
    ["the zone could not be kept", { keepTimeZone: async () => false }],
    ["the edition keeps no zone", {}],
  ])("changes nothing when %s", async (_, options) => {
    const { engine, kv } = await engineWith();
    const before = JSON.stringify(kv.dump());
    expect(await storeImport(engine, await checked(engine), options)).toBe("zone-not-kept");
    expect(JSON.stringify(kv.dump())).toBe(before);
    expect(await engine.restorePoints()).toEqual([]);
  });

  it("asks for no zone when every session has its instant", async () => {
    const { engine } = await engineWith();
    const check = (await checkImport(
      engine,
      await reading(file([play("a", 30)]), { timeZone: RECIFE }),
    )) as ImportCheck;
    const keepTimeZone = async () => {
      throw new Error("not asked");
    };
    expect(await storeImport(engine, check, { keepTimeZone })).toMatchObject({
      report: { sessions: 1 },
    });
  });
});

describe("two sessions in a row", () => {
  const next = play("b", 10);
  const ending = (overMs: number, more = {}) => ({
    ...play("a", 11),
    began: T0 - 11 * HOUR + overMs,
    minutes: 60,
    ...more,
  });

  it.each([1, 1500, 2000])(
    "end the first at the start of the next when it ends %i ms past it",
    async (over) => {
      const read = await reading(file([ending(over), next]));
      expect(read.sessions[0]).toMatchObject({
        id: "a",
        end: T0 - 10 * HOUR,
        activeMs: 60 * MINUTE - over,
      });
      expect(read.sessions[1]).toMatchObject({ id: "b", start: T0 - 10 * HOUR });
    },
  );

  it("leave neither in doubt for the source's rounding", async () => {
    const { engine } = await engineWith();
    const check = (await checkImport(
      engine,
      await reading(file([ending(1500), next])),
    )) as ImportCheck;
    expect(check.whole.sessions).toEqual({ added: 2, existing: 0, doubtful: 0 });
  });

  it("stay as they are when the first ends further past the next", async () => {
    const { engine } = await engineWith();
    const read = await reading(file([ending(2 * SECOND + 1), next]));
    expect(read.sessions[0]).toMatchObject({ end: T0 - 10 * HOUR + 2 * SECOND + 1 });
    const check = (await checkImport(engine, read)) as ImportCheck;
    expect(check.whole.sessions).toEqual({ added: 1, existing: 0, doubtful: 1 });
  });

  it.each([
    ["another game", { game: "road" }],
    ["another device", { on: "desk" }],
  ])("stay as they are when the first is of %s", async (_, more) => {
    const read = await reading(file([ending(1500, more), next]));
    expect(read.sessions[0]).toMatchObject({ end: T0 - 10 * HOUR + 1500 });
  });

  it("stay as they are when both start at once", async () => {
    const twin = { ...next, id: "a", minutes: 1 / 60 };
    const read = await reading(file([twin, next]));
    expect(read.sessions[0]).toMatchObject({ start: T0 - 10 * HOUR, activeMs: SECOND });
  });

  it("are cut in whatever order the file has them", async () => {
    const read = await reading(file([next, ending(1000)]));
    expect(read.sessions.map((s) => [s.id, s.end])).toEqual([
      ["b", T0 - 10 * HOUR + 50 * MINUTE],
      ["a", T0 - 10 * HOUR],
    ]);
  });
});
