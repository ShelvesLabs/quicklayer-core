import { describe, expect, it } from "vitest";
import type { Engine } from "../../src/engine/engine";
import {
  checkImport,
  type ImportCheck,
  type ImportDone,
  storeImport,
} from "../../src/importers/index";
import { HOUR, MINUTE } from "../../src/shared/time";
import { T0 } from "../../src/testing/time";
import { engineWith, file, imported, type Play, play, reading } from "./kit";

const checked = async (engine: Engine, text: string) =>
  (await checkImport(engine, await reading(text))) as ImportCheck;

const stored = async (engine: Engine, text: string) =>
  (await storeImport(engine, await checked(engine, text))) as ImportDone;

const here = (engine: Engine) => engine.historyView()?.view.sessions ?? [];
const gone = (check: ImportCheck) => check.notes.find((note) => note.code === "gone-there")?.count;

const three = [play("a", 30), play("b", 20), play("c", 10, { game: "road" })];

describe("the same file again", () => {
  it("has nothing to add, and says all of it is here", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(three));
    const check = await checked(engine, file(three));
    expect(check.whole.sessions).toEqual({ added: 0, existing: 3, doubtful: 0 });
    expect(check).toMatchObject({ adds: false, whyNot: "all-here", stayedOut: [] });
    expect(gone(check)).toBeUndefined();
  });

  it("adds nothing when stored all the same", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(three));
    const done = await stored(engine, file(three));
    expect(done.report).toMatchObject({ sessions: 0, daily: 0 });
    expect(here(engine)).toHaveLength(3);
  });

  it("adds nothing where its sessions have no id of the source", async () => {
    const { engine } = await engineWith();
    const nameless = three.map(({ id: _, ...rest }) => rest);
    await imported(engine, file(nameless));
    const check = await checked(engine, file(nameless));
    expect(check.whole.sessions).toEqual({ added: 0, existing: 3, doubtful: 0 });
    expect(gone(check)).toBeUndefined();
    expect((await stored(engine, file(nameless))).report.sessions).toBe(0);
    expect(here(engine)).toHaveLength(3);
  });

  it("adds nothing after its sessions became daily totals", async () => {
    const { engine } = await engineWith();
    const old = [play("a", 24 * 50), play("b", 24 * 45), play("c", 24 * 40, { game: "road" })];
    expect((await stored(engine, file(old))).report).toMatchObject({ sessions: 3 });
    expect(here(engine)).toHaveLength(0);
    const check = await checked(engine, file(old));
    expect(check.whole.sessions).toEqual({ added: 0, existing: 3, doubtful: 0 });
    expect(check.adds).toBe(false);
  });

  it("counts a session it holds twice only once", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, file([play("a", 30), play("a", 30)]));
    expect(check.whole.sessions).toEqual({ added: 1, existing: 1, doubtful: 0 });
    expect((await stored(engine, file([play("a", 30), play("a", 30)]))).report.sessions).toBe(1);
  });
});

describe("a later file of the same source", () => {
  it("adds only what is new", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(three));
    const later = [...three, play("d", 5), play("e", 3, { game: "road", minutes: 30 })];
    const check = await checked(engine, file(later));
    expect(check.whole.sessions).toEqual({ added: 2, existing: 3, doubtful: 0 });
    expect((await stored(engine, file(later))).report.sessions).toBe(2);
    expect(here(engine)).toHaveLength(5);
  });

  it("leaves in doubt a session edited there that crosses the one brought before", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(three));
    const edited: Play[] = [three[0], { ...three[1], id: "b2", minutes: 40 }, three[2]];
    const check = await checked(engine, file(edited));
    expect(check.whole.sessions).toEqual({ added: 0, existing: 2, doubtful: 1 });
    expect(check.stayedOut).toEqual([{ reason: "doubtful", count: 1 }]);
    expect(gone(check)).toBe(1);
    expect(check).toMatchObject({ adds: false, whyNot: "all-out" });
  });

  it("never takes back a session deleted there, and counts it", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(three));
    const check = await checked(engine, file([three[0], three[2]]));
    expect(gone(check)).toBe(1);
    await stored(engine, file([three[0], three[2]]));
    expect(here(engine)).toHaveLength(3);
  });
});

describe("what the source brought before and the file lacks", () => {
  it("is told with its time and its games", async () => {
    const { engine } = await engineWith();
    await imported(engine, file([...three, play("d", 15, { game: "road", minutes: 30 })]));
    const { notes } = await checked(engine, file([three[0], three[2]]));
    expect(notes).toEqual([
      {
        code: "gone-there",
        count: 2,
        activeMs: 80 * MINUTE,
        names: ["Moss Valley", "Lantern Road"],
      },
    ]);
  });

  it("is all the file lacks of what ended before it was made", async () => {
    const { engine } = await engineWith();
    await imported(engine, file([play("z", 100), ...three, play("y", 2)]));
    expect(gone(await checked(engine, file([three[1]], { written: T0 })))).toBe(4);
    expect(gone(await checked(engine, file([three[1]], { written: T0 - 5 * HOUR })))).toBe(3);
  });

  it("counts a file that does not say when it was made as made now", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(three));
    expect(gone(await checked(engine, file([three[1]])))).toBe(2);
    expect(gone(await checked(engine, file([])))).toBe(3);
  });

  it("is counted in the days kept as one total", async () => {
    const { engine } = await engineWith();
    const day = [play("a", 24 * 50), play("b", 24 * 50 - 2), play("c", 24 * 50 - 4)];
    await imported(engine, file(day));
    expect(here(engine)).toHaveLength(0);
    const check = await checked(engine, file([day[0], day[2]]));
    expect(check.notes).toMatchObject([{ code: "gone-there", count: 1, activeMs: 50 * MINUTE }]);
    expect(check.adds).toBe(false);
  });

  it("is not told for a file read with no time zone", async () => {
    const { engine } = await engineWith();
    const clocked = file([{ game: "moss", clock: "2026-10-03T15:00:00", minutes: 30 }], {
      written: T0,
    });
    const read = await reading(clocked, { timeZone: "America/Recife" });
    await storeImport(engine, (await checkImport(engine, read)) as ImportCheck, {
      keepTimeZone: async () => true,
    });
    expect(gone(await checked(engine, clocked))).toBeUndefined();
  });

  it("does not have a session the next one shortened by the rounding", async () => {
    const { engine } = await engineWith();
    const { id: _, ...first } = play("a", 30);
    const next = { ...first, began: T0 - 30 * HOUR + 50 * MINUTE - 1000 };
    await imported(engine, file([first]));
    const check = await checked(engine, file([first, next]));
    expect(gone(check)).toBeUndefined();
    expect(check.edited).toEqual([]);
  });

  it("is counted only for the file's account", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(three));
    const account = async () => "b".repeat(32);
    const other = await reading(file([three[0], three[2]], { owner: "77" }), { account });
    expect(gone((await checkImport(engine, other)) as ImportCheck)).toBeUndefined();
  });

  it("is not another source's play", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, file(three));
    await engine.importPlan({ ...check.plan, origin: "elsewhere" });
    expect(gone(await checked(engine, file([three[0], three[2]])))).toBeUndefined();
  });

  it("is not a session of a game the user has yet to link again", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(three));
    const games = [{ key: "moss", title: "Moss Valley", app: 1 }, { key: "road" }];
    expect(gone(await checked(engine, file(three, { games })))).toBeUndefined();
  });

  it("is told by what a session is, where the source gave it no id", async () => {
    const { engine } = await engineWith();
    const nameless = three.map(({ id: _, ...rest }) => rest);
    await imported(engine, file(nameless));
    expect(gone(await checked(engine, file([nameless[0], nameless[2]])))).toBe(1);
  });
});
