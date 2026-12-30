import { describe, expect, it } from "vitest";
import { createEngine } from "../../src/engine/engine";
import {
  checkImport,
  type ImportCheck,
  type ImportDone,
  openImport,
  readImport,
  recognizeImport,
  storeImport,
  undoImport,
} from "../../src/importers/index";
import { memoryKeyValue } from "../../src/platform";
import { MINUTE } from "../../src/shared/time";
import { manualTime, T0 } from "../../src/testing/time";
import { ACCOUNT, context, engineWith, file, notebook, play, reading } from "./kit";

const checked = async (engine: Parameters<typeof checkImport>[0], text: string) =>
  (await checkImport(engine, await reading(text))) as ImportCheck;

describe("opening a file", () => {
  it("takes a text within the importer's size and refuses a longer one", () => {
    const text = file([play("a", 20)]);
    expect(openImport(text, notebook)).toEqual({ importer: notebook, text });
    expect(openImport(text.padEnd(8192), notebook)).toMatchObject({ importer: notebook });
    expect(openImport(text.padEnd(8193), notebook)).toBe("too-large");
  });
});

describe("recognizing a file", () => {
  const recognized = (text: string) => {
    const open = openImport(text, notebook);
    return typeof open === "string" ? open : recognizeImport(open);
  };

  it("tells the importer and the version before anything is read", () => {
    expect(recognized(file([]))).toMatchObject({ importer: notebook, version: 2 });
  });

  it("answers the importer's reason for a file it does not know", () => {
    expect(recognized('{"app":"diary"}')).toBe("not-this-source");
    expect(recognized(file([], { edition: 3 }))).toBe("unknown-version");
  });
});

describe("reading a file", () => {
  it("gives the play under the id the edition has for the file's account", async () => {
    const read = await reading(file([play("a", 20), play("b", 10, { minutes: 0 })]));
    expect(read).toEqual({
      origin: "notebook",
      account: ACCOUNT,
      games: [
        { key: "moss", name: "Moss Valley", number: 1, appId: 1 },
        { key: "road", name: "Lantern Road", number: 2, appId: 2 },
      ],
      sessions: [
        {
          id: "a",
          game: "moss",
          start: T0 - 20 * 60 * MINUTE,
          end: T0 - 1150 * MINUTE,
          activeMs: 50 * MINUTE,
        },
      ],
      totals: [],
      leftOut: [{ reason: "malformed", count: 1 }],
      notes: [],
    });
  });

  it("leaves the account out when the file names none the edition takes", async () => {
    expect(await reading(file([], { owner: "77" }))).not.toHaveProperty("account");
    expect(await reading(file([], { owner: undefined }))).not.toHaveProperty("account");
  });

  it("answers the importer's reason when the rows do not read after all", async () => {
    const cut = { importer: notebook, version: 2, rows: () => "damaged" as const };
    expect(await readImport(cut, context)).toBe("damaged");
  });
});

describe("checking an import", () => {
  it("tells what would go in with nothing written", async () => {
    const { engine, kv } = await engineWith();
    const before = JSON.stringify(kv.dump());
    const check = await checked(engine, file([play("a", 20), play("b", 10, { game: "road" })]));
    expect(check.whole).toMatchObject({ sessions: { added: 2, existing: 0 }, games: [1, 2] });
    expect(check.plan.sessions[0]).toEqual({
      id: "a",
      appId: 1,
      name: "Moss Valley",
      account: ACCOUNT,
      start: T0 - 20 * 60 * MINUTE,
      end: T0 - 1150 * MINUTE,
      activeMs: 50 * MINUTE,
    });
    expect(check.adds).toBe(true);
    expect(JSON.stringify(kv.dump())).toBe(before);
    expect(await engine.restorePoints()).toEqual([]);
  });

  it("brings nothing of a game nobody linked", async () => {
    const { engine } = await engineWith();
    const games = [{ key: "moss", title: "Moss Valley" }];
    const check = await checked(engine, file([play("a", 20)], { games }));
    expect(check.plan.sessions).toEqual([]);
    expect(check.adds).toBe(false);
  });

  it("has nothing to confirm before the history opens", async () => {
    const { clock, scheduler } = manualTime();
    const closed = createEngine({
      kv: memoryKeyValue(),
      storage: "memory",
      source: null,
      clock,
      scheduler,
    });
    expect(await checkImport(closed, await reading(file([play("a", 20)])))).toBe("not-ready");
  });

  it("answers the history's reason for a plan it does not take", async () => {
    const { engine } = await engineWith();
    const read = await reading(file([play("a", 20)]));
    expect(await checkImport(engine, { ...read, origin: "Not An Id" })).toBe("bad-origin");
  });
});

describe("storing an import", () => {
  it("writes once, after one restore point, and tells what went in", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, file([play("a", 20), play("b", 10)]));
    const done = (await storeImport(engine, check)) as ImportDone;
    expect(done.report).toEqual({ sessions: 2, daily: 0, malformed: 0 });
    const points = await engine.restorePoints();
    expect(points).toHaveLength(1);
    expect(done.restorePoint).toEqual(points?.[0]);
    expect(engine.historyView()?.view.sessions.map((s) => s.origin)).toEqual([
      "notebook",
      "notebook",
    ]);
  });

  it("stores nothing when no restore point can be saved, unless the user goes on", async () => {
    const full = { ...memoryKeyValue(), set: () => Promise.reject(new Error("disk full")) };
    const { engine } = await engineWith({ restorePoints: full });
    const check = await checked(engine, file([play("a", 20)]));
    expect(await storeImport(engine, check)).toBe("no-restore-point");
    expect(engine.historyView()?.view.sessions).toEqual([]);
    const done = (await storeImport(engine, check, { withoutRestorePoint: true })) as ImportDone;
    expect(done).toMatchObject({ report: { sessions: 1 }, restorePoint: null });
  });
});

describe("undoing an import", () => {
  it("brings the history back to before it", async () => {
    const { engine } = await engineWith();
    const first = (await storeImport(
      engine,
      await checked(engine, file([play("a", 30)])),
    )) as ImportDone;
    const text = file([play("a", 30), play("b", 20), play("c", 10)]);
    const second = (await storeImport(engine, await checked(engine, text))) as ImportDone;
    expect(second.report.sessions).toBe(2);
    expect(await undoImport(engine, second)).toBe("restored");
    expect(engine.historyView()?.view.sessions.map((s) => s.id.split("/id:")[1])).toEqual(["a"]);
    expect((await checked(engine, text)).whole.sessions).toMatchObject({ added: 2, existing: 1 });
    expect(await undoImport(engine, first)).toBe("restored");
    expect(engine.historyView()?.view.sessions).toEqual([]);
  });

  it("has nothing to go back to where the edition keeps no restore points", async () => {
    const { engine } = await engineWith({ restorePoints: null });
    const done = (await storeImport(
      engine,
      await checked(engine, file([play("a", 20)])),
    )) as ImportDone;
    expect(done).toMatchObject({ report: { sessions: 1 }, restorePoint: null });
    expect(await undoImport(engine, done)).toBe("cannot-undo");
    expect(engine.historyView()?.view.sessions).toHaveLength(1);
  });

  it("takes no restore point for its own when another was saved at the same time", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, file([play("a", 20)]));
    const importing = storeImport(engine, check);
    const other = engine.importPlan({ ...check.plan, origin: "elsewhere" });
    const [done] = await Promise.all([importing, other]);
    expect(await engine.restorePoints()).toHaveLength(2);
    expect(done).toMatchObject({ restorePoint: null });
  });
});
