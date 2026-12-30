import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Engine } from "../../src/engine/engine";
import { isOrigin } from "../../src/history/plan";
import {
  checkImport,
  HISTORY_IMPORTERS,
  type HistoryImporter,
  type ImportCheck,
  importerFor,
  storeImport,
} from "../../src/importers/index";
import { diary, engineWith, file, play, reading, roomy } from "./kit";

const fixtures = join(import.meta.dirname, "..", "fixtures", "importers");
const example = readFileSync(join(fixtures, "source-1", "export.json"), "utf8");
const tables = readFileSync(join(fixtures, "source-2", "tables.json"), "utf8");

describe("the importers this version has", () => {
  it("keep their play under ids no two share, none of them a program's name", () => {
    const origins = HISTORY_IMPORTERS.map((importer) => importer.origin);
    expect(new Set(origins).size).toBe(origins.length);
    for (const { origin, name } of HISTORY_IMPORTERS) {
      expect(isOrigin(origin)).toBe(true);
      expect(origin).toMatch(/^source-\d+$/);
      expect(name.toLowerCase()).not.toContain(origin);
    }
  });

  it("tell whose file a text is", () => {
    expect(importerFor(example, HISTORY_IMPORTERS)?.origin).toBe("source-1");
    expect(importerFor(tables, HISTORY_IMPORTERS)?.origin).toBe("source-2");
    expect(importerFor(file([play("a", 30)]), HISTORY_IMPORTERS)).toBeNull();
  });
});

describe("the databases they read", () => {
  const databases = HISTORY_IMPORTERS.flatMap(({ database }) => database ?? []);

  it("are handed over under marks no two share, none of them a program's name", () => {
    const formats = databases.map((database) => database.format);
    expect(new Set(formats).size).toBe(formats.length);
    for (const format of formats) expect(format).toMatch(/^source-\d+-tables$/);
  });

  it("are found by the account's number, in a folder of their own", () => {
    for (const { place } of databases) {
      expect(place).toContain("/{account}/");
      expect(place.startsWith("/")).toBe(false);
      expect(place).not.toContain("..");
    }
  });
});

describe("two programs that hold the same play", () => {
  const keepTimeZone = async () => true;
  const checked = async (engine: Engine, text: string, importer: HistoryImporter) =>
    (await checkImport(
      engine,
      await reading(text, { timeZone: "America/Recife" }, importer),
    )) as ImportCheck;

  const instants = file([play("a", 30), play("b", 20, { game: "road" })]);
  // The one took the other's history: the same play, under ids of its own.
  const carried = file([play("x", 30), play("y", 20, { game: "road" }), play("z", 10)]);

  it.each([
    ["the first's file, then the second's", roomy, diary],
    ["the second's file, then the first's", diary, roomy],
  ])(
    "have here already what the later file repeats to the millisecond: %s",
    async (_, first, second) => {
      const { engine } = await engineWith();
      await storeImport(engine, await checked(engine, instants, first));
      const later = await checked(engine, carried, second);
      expect(later.sessions).toEqual({ added: 1, existing: 2, doubtful: 0 });
      expect(later.elsewhere).toEqual({ same: 2, doubtful: 0 });
      expect(later.whole.sessions).toEqual({ added: 1, existing: 0, doubtful: 0 });
      expect(later.stayedOut).toEqual([]);
      await storeImport(engine, later);
      expect(
        engine
          .historyView()
          ?.view.sessions.map((s) => s.origin)
          .sort(),
      ).toEqual([first.origin, first.origin, second.origin].sort());
    },
  );

  it("leave in doubt what the later file has at the same time, less than the same", async () => {
    const { engine } = await engineWith();
    await storeImport(engine, await checked(engine, instants, roomy));
    const shorter = file([play("x", 30, { minutes: 49 }), play("y", 20.5, { game: "road" })]);
    const later = await checked(engine, shorter, diary);
    expect(later.sessions).toEqual({ added: 0, existing: 0, doubtful: 2 });
    expect(later.elsewhere).toEqual({ same: 0, doubtful: 0 });
    expect(later.stayedOut).toEqual([{ reason: "doubtful", count: 2 }]);
    expect(later).toMatchObject({ adds: false, whyNot: "all-out" });
  });

  it("have it here already when both have only a local time, read in one zone", async () => {
    const byClock = (id: string) => ({
      id,
      game: "moss",
      clock: "2026-10-01 21:00:00",
      minutes: 50,
    });
    const { engine } = await engineWith();
    const first = await checked(engine, file([byClock("a")]), roomy);
    await storeImport(engine, first, { keepTimeZone });
    const later = await checked(engine, file([byClock("x")]), diary);
    expect(later.sessions).toEqual({ added: 0, existing: 1, doubtful: 0 });
    expect(later).toMatchObject({ adds: false, whyNot: "all-here" });
  });

  it("keep each program's play apart where nothing crosses", async () => {
    const { engine } = await engineWith();
    await storeImport(engine, await checked(engine, instants, roomy));
    const other = await checked(
      engine,
      file([play("a", 10), play("b", 5, { game: "road", minutes: 4 })]),
      diary,
    );
    expect(other.whole.sessions).toEqual({ added: 2, existing: 0, doubtful: 0 });
  });
});
