import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Engine } from "../../src/engine/engine";
import {
  checkImport,
  type HistoryImporter,
  type ImportCheck,
  openImport,
  type ReadContext,
  readImport,
  recognizeImport,
  type SourceReading,
  storeImport,
} from "../../src/importers/index";
import { source1 } from "../../src/importers/source-1";
import { source2 } from "../../src/importers/source-2";
import { MINUTE } from "../../src/shared/time";
import { ACCOUNT, engineWith } from "./kit";

const fixtures = join(import.meta.dirname, "..", "fixtures", "importers");
const EXPORT = readFileSync(join(fixtures, "source-1", "export.json"), "utf8");
const TABLES = readFileSync(join(fixtures, "source-2", "tables.json"), "utf8");

const NUMBER: string = JSON.parse(TABLES).account;
const SIBLING = "76561190000000043";
const OTHER = "b".repeat(32);
const COMET = 910030;

type Row = Record<string, unknown>;

/** The first source's export with these rows for its sessions. */
const exported = (rows: readonly Row[]) => {
  const root = JSON.parse(EXPORT);
  const [first] = root.sessions;
  root.sessions = rows.map((row, i) => ({
    ...first,
    session_id: `${i}`.padStart(32, "c"),
    ...row,
  }));
  return JSON.stringify(root);
};

/** The second source's tables with these rows of play, for the account of this number. */
const tables = (rows: readonly Row[], account = NUMBER) => {
  const root = JSON.parse(TABLES);
  root.account = account;
  root.tables.play_time = rows.map((row) => ({ migrated: null, ...row }));
  return JSON.stringify(root);
};

/** A row the first source took from the second: the same game, local time and length, with an id
 *  of its own and no instant. */
const carried = (row: Row): Row => ({
  ...row,
  game_name: "Paper Comet",
  started_at_utc: null,
  tz_offset_min: null,
  device_id: "",
});

const edition: ReadContext = {
  account: async (number) => ({ [NUMBER]: ACCOUNT, [SIBLING]: OTHER })[number] ?? null,
  shortcuts: async () => [],
  timeZone: "America/Recife",
};

async function read(text: string, importer: HistoryImporter): Promise<SourceReading> {
  const open = openImport(text, importer);
  if (typeof open === "string") throw new Error(open);
  const known = recognizeImport(open);
  if (typeof known === "string") throw new Error(known);
  return (await readImport(known, edition)) as SourceReading;
}

const keepTimeZone = async () => true;

const checked = async (engine: Engine, text: string, importer: HistoryImporter) =>
  (await checkImport(engine, await read(text, importer))) as ImportCheck;

async function stored(engine: Engine, text: string, importer: HistoryImporter) {
  const check = await checked(engine, text, importer);
  await storeImport(engine, check, { keepTimeZone });
  return check;
}

const played = (engine: Engine, appId: number) => {
  const { sessions = [], daily = [] } = engine.historyView()?.view ?? {};
  return [...sessions, ...daily]
    .filter((record) => record.appId === appId)
    .reduce((sum, record) => sum + record.activeMs, 0);
};

/** The sum of the counts by game. */
const byGame = (check: ImportCheck) =>
  check.games.reduce(
    (sum, { counts }) => ({
      added: sum.added + counts.added,
      existing: sum.existing + counts.existing,
      doubtful: sum.doubtful + counts.doubtful,
    }),
    { added: 0, existing: 0, doubtful: 0 },
  );

describe("the two sources' examples, which share one session", () => {
  it("have it here already when the second source's comes after the first's", async () => {
    const { engine } = await engineWith();
    await stored(engine, EXPORT, source1);
    const later = await checked(engine, TABLES, source2);
    expect(later.elsewhere).toEqual({ same: 1, doubtful: 0 });
    expect(later.sessions).toEqual({ added: 6, existing: 1, doubtful: 0 });
    expect(later.whole.sessions).toEqual({ added: 6, existing: 0, doubtful: 0 });
    expect(later.games.find((game) => game.appId === COMET)?.counts).toEqual({
      added: 0,
      existing: 1,
      doubtful: 0,
    });
    expect(byGame(later)).toEqual(later.sessions);
  });

  it("have it here already when the first source's comes after the second's", async () => {
    const { engine } = await engineWith();
    await stored(engine, TABLES, source2);
    const later = await checked(engine, EXPORT, source1);
    expect(later.elsewhere).toEqual({ same: 1, doubtful: 0 });
    expect(later.sessions).toEqual({ added: 8, existing: 1, doubtful: 1 });
    expect(byGame(later)).toEqual(later.sessions);
  });

  it.each([
    ["the first, then the second", EXPORT, source1, TABLES, source2],
    ["the second, then the first", TABLES, source2, EXPORT, source1],
  ])("count it once with both stored: %s", async (_, first, by, second, then) => {
    const { engine } = await engineWith();
    await stored(engine, first, by);
    const before = played(engine, COMET);
    const later = await stored(engine, second, then);
    expect(played(engine, COMET)).toBe(before);
    expect(before).toBe(45 * MINUTE);
    expect(later.plan.sessions.map((s) => s.appId)).not.toContain(COMET);
  });

  it("add nothing when either comes a second time after both", async () => {
    const { engine } = await engineWith();
    await stored(engine, EXPORT, source1);
    await stored(engine, TABLES, source2);
    for (const [text, importer] of [
      [EXPORT, source1],
      [TABLES, source2],
    ] as const) {
      const again = await checked(engine, text, importer);
      expect(again.sessions.added).toBe(0);
      expect(again.plan.sessions.length).toBe(
        again.whole.sessions.existing + again.whole.sessions.doubtful,
      );
    }
  });
});

describe("a session both sources hold", () => {
  const row = { game_id: "910030", date_time: "2026-10-03T15:00:00.250000", duration: 1800 };
  /** One row in the file that goes in first, and one in the file that comes later. */
  const cases = (held: Row, later: Row) =>
    [
      ["the first, then the second", exported([carried(held)]), source1, tables([later]), source2],
      ["the second, then the first", tables([held]), source2, exported([carried(later)]), source1],
    ] as const;

  it.each(cases(row, row))(
    "is here already, read by one zone's clock: %s",
    async (_, first, by, second, then) => {
      const { engine } = await engineWith();
      await stored(engine, first, by);
      const later = await checked(engine, second, then);
      expect(later.sessions).toEqual({ added: 0, existing: 1, doubtful: 0 });
      expect(later).toMatchObject({ adds: false, whyNot: "all-here" });
    },
  );

  it.each(cases(row, { ...row, duration: 1799 }))(
    "is in doubt where the two do not tell it the same: %s",
    async (_, first, by, second, then) => {
      const { engine } = await engineWith();
      await stored(engine, first, by);
      const later = await checked(engine, second, then);
      expect(later.sessions).toEqual({ added: 0, existing: 0, doubtful: 1 });
      expect(later.stayedOut).toEqual([{ reason: "doubtful", count: 1 }]);
      await storeImport(engine, later, { keepTimeZone });
      expect(played(engine, COMET)).toBe(30 * MINUTE);
    },
  );

  // Older than the sessions the history keeps whole: the first import left a day's total.
  const old = { ...row, date_time: "2026-07-04T15:00:00.250000" };

  it.each(cases(old, old))(
    "is in doubt, never summed, once the history keeps only its day: %s",
    async (_, first, by, second, then) => {
      const { engine } = await engineWith();
      await stored(engine, first, by);
      expect(engine.historyView()?.view.sessions).toEqual([]);
      const later = await checked(engine, second, then);
      expect(later.sessions).toEqual({ added: 0, existing: 0, doubtful: 1 });
      await storeImport(engine, later, { keepTimeZone });
      expect(played(engine, COMET)).toBe(30 * MINUTE);
    },
  );

  it("is in doubt where the first source has it by an instant a little off", async () => {
    const { engine } = await engineWith();
    const instant = Date.parse("2026-10-03T18:00:01Z") / 1000;
    await stored(engine, exported([{ ...row, started_at_utc: instant }]), source1);
    const later = await checked(engine, tables([row]), source2);
    expect(later.sessions).toEqual({ added: 0, existing: 0, doubtful: 1 });
  });
});

describe("one past in the databases of two accounts", () => {
  const past = [
    { game_id: "910030", date_time: "2026-10-03T15:00:00.250000", duration: 1800 },
    { game_id: "910010", date_time: "2026-10-04T21:00:00", duration: 2400 },
  ];
  const own = { game_id: "910010", date_time: "2026-10-06T10:00:00.500000", duration: 600 };

  it("goes in once: the second account's copy of it is here already", async () => {
    const { engine } = await engineWith();
    await stored(engine, tables(past), source2);
    const sibling = await checked(engine, tables([...past, own], SIBLING), source2);
    expect(sibling.elsewhere).toEqual({ same: 2, doubtful: 0 });
    expect(sibling.sessions).toEqual({ added: 1, existing: 2, doubtful: 0 });
    expect(sibling.plan.sessions).toMatchObject([{ appId: 910010, account: OTHER }]);
    expect(byGame(sibling)).toEqual(sibling.sessions);
    await storeImport(engine, sibling, { keepTimeZone });
    expect(played(engine, COMET)).toBe(30 * MINUTE);
  });

  it("is in doubt for the second account once the history keeps only its days", async () => {
    const before = (row: Row) => ({
      ...row,
      date_time: `${row.date_time}`.replace("-10-", "-07-"),
    });
    const older = past.map(before);
    const { engine } = await engineWith();
    await stored(engine, tables(older), source2);
    const sibling = await checked(engine, tables([...older, own], SIBLING), source2);
    expect(sibling.elsewhere).toEqual({ same: 0, doubtful: 2 });
    expect(sibling.sessions).toEqual({ added: 1, existing: 0, doubtful: 2 });
    expect(sibling.stayedOut).toEqual([{ reason: "doubtful", count: 2 }]);
    const done = await storeImport(engine, sibling, { keepTimeZone });
    expect(done).toMatchObject({ stayedOut: [{ reason: "doubtful", count: 2 }] });
    expect(played(engine, COMET)).toBe(30 * MINUTE);
  });

  it("leaves the second account's own play in no doubt", async () => {
    const { engine } = await engineWith();
    await stored(engine, tables(past), source2);
    const sibling = await checked(engine, tables([own], SIBLING), source2);
    expect(sibling.sessions).toEqual({ added: 1, existing: 0, doubtful: 0 });
    expect(sibling.elsewhere).toEqual({ same: 0, doubtful: 0 });
  });

  it("is told once more as here when the first account's database comes again", async () => {
    const { engine } = await engineWith();
    await stored(engine, tables(past), source2);
    await stored(engine, tables(past, SIBLING), source2);
    const again = await checked(engine, tables(past), source2);
    expect(again.sessions).toEqual({ added: 0, existing: 2, doubtful: 0 });
    expect(again.elsewhere).toEqual({ same: 0, doubtful: 0 });
  });
});
