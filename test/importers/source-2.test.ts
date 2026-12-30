import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkImport,
  HISTORY_IMPORTERS,
  type ImportCheck,
  type ImportDone,
  openImport,
  type ReadContext,
  readImport,
  recognizeImport,
  type SourceReading,
  storeImport,
  undoImport,
} from "../../src/importers/index";
import { source2 } from "../../src/importers/source-2";
import { HOUR, MINUTE, SECOND } from "../../src/shared/time";
import { ACCOUNT, engineWith, keepingTotals } from "./kit";

const TABLES = readFileSync(
  join(import.meta.dirname, "..", "fixtures", "importers", "source-2", "tables.json"),
  "utf8",
);

const RECIFE = "America/Recife";
const [COMET, TIDEBOUND, KILN, HARBOR, UNNAMED, ROAD] = [
  "910030",
  "910010",
  "3000000101",
  "910050",
  "910060",
  "910040",
];

type Row = Record<string, unknown>;
interface Root {
  [key: string]: unknown;
  tables: Record<string, Row[]>;
}

const NUMBER: string = JSON.parse(TABLES).account;

/** The example with a change made to it. */
const edited = (change: (root: Root) => void): string => {
  const root = JSON.parse(TABLES);
  change(root);
  return JSON.stringify(root);
};

/** The example with one row in the place of all its rows. */
const withRow = (row: Row) =>
  edited((root) => {
    const rows = root.tables.play_time;
    rows.splice(0, rows.length, { ...rows[1], ...row });
  });

const upTo = (last: number) => Array.from({ length: last }, (_, i) => ({ id: i + 1 }));
const inVersion = (last: number) =>
  edited((root) => Object.assign(root.tables, { migration: upTo(last) }));

const edition: ReadContext = {
  account: async (number) => (number === NUMBER ? ACCOUNT : null),
  shortcuts: async () => [],
  timeZone: RECIFE,
};

const recognized = (text: string) => {
  const open = openImport(text, source2);
  return typeof open === "string" ? open : recognizeImport(open);
};

async function staged(text: string, more: Partial<ReadContext> = {}) {
  const known = recognized(text);
  return typeof known === "string" ? known : readImport(known, { ...edition, ...more });
}

const read = async (text = TABLES, more: Partial<ReadContext> = {}) =>
  (await staged(text, more)) as SourceReading;

const only = async (row: Row) => read(withRow(row));

/** An instant by Recife's clock, three hours behind UTC all year. */
const at = (local: string) => Date.parse(`${local}-03:00`);

describe("the second source", () => {
  it("is read after the first, under an id that is not its name", () => {
    expect(HISTORY_IMPORTERS.map((importer) => importer.origin)).toEqual(["source-1", "source-2"]);
    expect(source2).toMatchObject({ origin: "source-2", endings: [".db"], neverOpens: [] });
    expect(source2.maxChars).toBe(16 * 1024 * 1024);
  });

  it("asks for the tables it reads, and the example holds no column more", () => {
    const { tables = {} } = source2.database ?? {};
    const held: Root["tables"] = JSON.parse(TABLES).tables;
    expect(Object.keys(held)).toEqual(Object.keys(tables));
    const columns = Object.entries(held).flatMap(([table, rows]) =>
      rows.map((row) => [table, Object.keys(row)] as const),
    );
    for (const [table, taken] of columns) expect(tables[table]).toEqual(taken);
  });
});

describe("recognizing its database", () => {
  it("knows it by the last version it went through", () => {
    expect(recognized(TABLES)).toMatchObject({ version: 10 });
  });

  it.each([3, 4, 5, 6, 7, 8, 9, 10])("reads version %i", async (version) => {
    expect(recognized(inVersion(version))).toMatchObject({ version });
    expect((await read(inVersion(version))).sessions).toHaveLength(8);
  });

  it.each([1, 2, 11, 18])("refuses version %i as one it does not know", (version) => {
    expect(recognized(inVersion(version))).toBe("unknown-version");
  });

  it.each([
    [
      "the first source's tables",
      '{"format":"source-1-tables","tables":{"migration":[{"id":10}]}}',
    ],
    ["a database that keeps no versions", '{"format":"source-2-tables","tables":{"play_time":[]}}'],
    ["a file of this very package", '{"schema":2,"sessions":[],"daily":[]}'],
    ["a text that is no JSON", "SQLite format 3"],
  ])("refuses %s as not its own", (_, text) => {
    expect(recognized(text)).toBe("not-this-source");
  });

  it("refuses its tables cut short, or with no table of play, as damaged", async () => {
    expect(await staged(TABLES.slice(0, 400))).toBe("damaged");
    expect(
      await staged(edited((root) => Object.assign(root.tables, { play_time: undefined }))),
    ).toBe("damaged");
  });

  it("reads a database from before it had rules and groups", async () => {
    const early = edited((root) => {
      root.tables = { migration: upTo(8), play_time: root.tables.play_time };
    });
    const reading = await read(early);
    expect(reading.sessions).toHaveLength(8);
    expect(reading.notes.map((note) => note.code)).toEqual(["local-time"]);
    expect(reading.games.find((game) => game.key === TIDEBOUND)).not.toHaveProperty("name");
  });
});

describe("what the example brings", () => {
  it("is the play of six games, by the account the edition has for the folder's number", async () => {
    const reading = await read();
    expect(reading).toMatchObject({
      origin: "source-2",
      account: ACCOUNT,
      takenAt: Date.parse("2026-10-01T12:00:00Z"),
      timeZone: RECIFE,
    });
    expect(reading.games.map((game) => [game.key, game.name, game.appId])).toEqual([
      [COMET, "Paper Comet", 910030],
      [TIDEBOUND, "Tidebound", 910010],
      [KILN, "Night Kiln", null],
      [HARBOR, "Quiet Harbor", 910050],
      [UNNAMED, undefined, 910060],
      [ROAD, "Lantern Road", 910040],
    ]);
  });

  it("keeps the account's number and the program's name nowhere", async () => {
    const text = JSON.stringify(await read());
    expect(text).not.toContain(NUMBER);
    expect(text.toLowerCase()).not.toContain(source2.name.toLowerCase());
  });

  it("reads every time by the clock of the import's zone, and says so", async () => {
    const reading = await read();
    expect(reading.sessions).toHaveLength(8);
    expect(reading.sessions[0]).toEqual({
      game: COMET,
      start: at("2026-09-20T19:30:00"),
      end: at("2026-09-20T20:15:00"),
      activeMs: 45 * MINUTE,
      flags: { startUncertain: true, endUncertain: true },
    });
    expect(reading.sessions.every((s) => s.flags?.startUncertain)).toBe(true);
    expect(reading.notes[0]).toEqual({ code: "local-time", count: 8, timeZone: RECIFE });
  });

  it("gives its sessions no id and no device: they are known by what they are", async () => {
    for (const s of (await read()).sessions) {
      expect(s).not.toHaveProperty("id");
      expect(s).not.toHaveProperty("device");
    }
  });

  it("keeps the fraction of a start and of a time to the millisecond", async () => {
    const [, , late] = (await read()).sessions;
    expect(late.start).toBe(at("2026-09-22T23:40:00.500"));
    expect(late.activeMs).toBe(1_199_500);
  });

  it("leaves the two rows of a play that crossed midnight as two sessions in a row", async () => {
    const [, , late, early] = (await read()).sessions;
    expect(late.end).toBe(at("2026-09-23T00:00:00"));
    expect(early.start).toBe(late.end);
  });

  it("leaves every time out, counted, where no zone can be read", async () => {
    const reading = await read(TABLES, { timeZone: undefined });
    expect(reading.sessions).toEqual([]);
    expect(reading.leftOut).toContainEqual({ reason: "unplaced", count: 9 });
    expect(reading).not.toHaveProperty("timeZone");
  });

  it("takes every marked row as a change to its game's total, whatever the mark", async () => {
    const reading = await read();
    expect(reading.totals).toEqual([
      { game: TIDEBOUND, activeMs: 90 * MINUTE },
      { game: COMET, activeMs: -15 * MINUTE },
      { game: ROAD, activeMs: HOUR },
      { game: HARBOR, activeMs: 3 * HOUR },
    ]);
    expect(reading.leftOut.map((out) => out.reason)).not.toContain("unknown-kind");
  });

  it("carries no mark's text: it may be a path of the device it was written on", async () => {
    const text = JSON.stringify(await read());
    expect(text).not.toContain("old-times");
    expect(text).not.toContain("manually");
  });

  it("has a game with a total and no session", async () => {
    const reading = await read();
    expect(reading.sessions.filter((s) => s.game === ROAD)).toEqual([]);
    expect(reading.games.map((game) => game.key)).toContain(ROAD);
  });

  it("puts a row of more than a day in doubt for its length, with its time", async () => {
    const reading = await read();
    expect(reading.leftOut).toContainEqual({ reason: "too-long", count: 1, activeMs: 26 * HOUR });
    expect(reading.sessions.filter((s) => s.game === HARBOR)).toHaveLength(2);
    expect(reading.sessions.every((s) => s.activeMs <= 24 * HOUR)).toBe(true);
  });

  it("counts the row it does not understand, and the others go on", async () => {
    expect((await read()).leftOut).toContainEqual({ reason: "malformed", count: 1 });
  });

  it("tells what the program has that is not carried, and the hidden games that will show", async () => {
    const [, ...notes] = (await read()).notes;
    expect(notes).toEqual([
      { code: "groups", count: 2, names: ["Tidebound", "Paper Comet"] },
      { code: "rules", count: 2, names: ["Quiet Harbor", UNNAMED] },
      { code: "hidden-there", count: 1, names: ["Quiet Harbor"] },
    ]);
  });
});

describe("one row of its play", () => {
  it("takes a session of exactly a day, and none of a second more", async () => {
    expect((await only({ duration: 86_400 })).sessions).toHaveLength(1);
    const over = await only({ duration: 86_401 });
    expect(over.sessions).toEqual([]);
    expect(over.leftOut).toEqual([{ reason: "too-long", count: 1, activeMs: 86_401 * SECOND }]);
  });

  it("is a change to a total with a mark that is no text at all", async () => {
    const reading = await only({ migrated: 1, duration: -30 });
    expect(reading.totals).toEqual([{ game: TIDEBOUND, activeMs: -30 * SECOND }]);
    expect(reading.sessions).toEqual([]);
  });

  it("reads the hour a clock went through twice as the first of the two", async () => {
    const reading = await read(withRow({ date_time: "2026-11-01T01:30:00" }), {
      timeZone: "America/New_York",
    });
    expect(reading.sessions[0].start).toBe(Date.parse("2026-11-01T05:30:00Z"));
  });

  it.each([
    ["no start", { date_time: null }],
    ["a start that is no date", { date_time: "yesterday" }],
    ["a start written as a number", { date_time: 1_790_000_000 }],
    ["no time", { duration: null }],
    ["a time of nothing", { duration: 0 }],
    ["a time below zero", { duration: -60 }],
    ["a time written as text", { duration: "1800" }],
    ["no game", { game_id: null }],
    ["a game that is no number", { game_id: "tidebound" }],
  ])("is not understood with %s", async (_, wrong) => {
    const reading = await only(wrong);
    expect(reading.sessions).toEqual([]);
    expect(reading.leftOut).toEqual([{ reason: "malformed", count: 1 }]);
  });

  it("is not understood as a change to a total with a time that is no number", async () => {
    const reading = await only({ migrated: "manually-changed", duration: null });
    expect(reading.totals).toEqual([]);
    expect(reading.leftOut).toEqual([{ reason: "malformed", count: 1 }]);
  });

  it("counts once where the database holds it twice over", async () => {
    const twice = edited((root) => {
      const [row] = root.tables.play_time;
      root.tables.play_time = [row, { ...row }];
    });
    const { engine } = await engineWith();
    const check = (await checkImport(engine, await read(twice))) as ImportCheck;
    expect(check.whole.sessions).toEqual({ added: 1, existing: 1, doubtful: 0 });
  });
});

describe("whose database it is", () => {
  it("has no account where the edition gave no number, and asks whose play it is", async () => {
    const loose = edited((root) => Object.assign(root, { account: undefined }));
    const reading = await read(loose);
    expect(reading).not.toHaveProperty("account");
    const { engine } = await engineWith();
    const check = (await checkImport(engine, reading)) as ImportCheck;
    expect(check.notes[0]).toEqual({ code: "no-account", count: 8 });
  });

  it("has no account when the edition does not take the number", async () => {
    expect(await read(TABLES, { account: async () => null })).not.toHaveProperty("account");
  });
});

describe("the example through an import", () => {
  const keepTimeZone = async () => true;

  it("is previewed whole: what goes in, what is in doubt, the game to link and the totals", async () => {
    const { engine } = await engineWith();
    const check = (await checkImport(keepingTotals(engine), await read())) as ImportCheck;
    expect(check.whole.sessions).toEqual({ added: 7, existing: 0, doubtful: 0 });
    expect(check.games.map((game) => [game.name, game.sessions, game.counts.added])).toEqual([
      ["Paper Comet", 1, 1],
      ["Tidebound", 3, 3],
      ["Quiet Harbor", 2, 2],
      [undefined, 1, 1],
    ]);
    expect(check.toLink.map((game) => [game.name, game.number, game.sessions])).toEqual([
      ["Night Kiln", 3000000101, 1],
    ]);
    expect(check.totals.map((total) => [total.name, total.activeMs, total.outcome])).toEqual([
      ["Tidebound", 90 * MINUTE, "new"],
      ["Paper Comet", -15 * MINUTE, "new"],
      ["Lantern Road", HOUR, "new"],
      ["Quiet Harbor", 3 * HOUR, "new"],
    ]);
    expect(check.stayedOut).toEqual([
      { reason: "malformed", count: 1 },
      { reason: "too-long", count: 1, activeMs: 26 * HOUR },
      { reason: "to-link", count: 1 },
    ]);
    expect(check).toMatchObject({ adds: true, timeZone: RECIFE });
  });

  it("is stored only once its zone is kept", async () => {
    const { engine } = await engineWith();
    const check = (await checkImport(engine, await read())) as ImportCheck;
    expect(await storeImport(engine, check)).toBe("zone-not-kept");
    expect(engine.historyView()?.view.sessions).toEqual([]);
  });

  it("is stored once, comes again with nothing to add, and is undone", async () => {
    const { engine } = await engineWith();
    const check = (await checkImport(keepingTotals(engine), await read())) as ImportCheck;
    const done = (await storeImport(engine, check, { keepTimeZone })) as ImportDone;
    expect(done.report).toMatchObject({ sessions: 7 });
    expect(done.stayedOut.map((out) => out.reason)).toEqual(["malformed", "too-long", "to-link"]);
    const again = (await checkImport(engine, await read())) as ImportCheck;
    expect(again.whole.sessions).toEqual({ added: 0, existing: 7, doubtful: 0 });
    expect(await undoImport(engine, done)).toBe("restored");
    expect(engine.historyView()?.view.sessions).toEqual([]);
  });

  it("brings only what is new from the same database copied again later", async () => {
    const { engine } = await engineWith();
    const first = (await checkImport(engine, await read())) as ImportCheck;
    await storeImport(engine, first, { keepTimeZone });
    const later = edited((root) => {
      const played = { game_id: TIDEBOUND, date_time: "2026-10-02T19:00:00.400000", duration: 900 };
      root.tables.play_time.reverse().push({ ...played, migrated: null });
    });
    const check = (await checkImport(engine, await read(later))) as ImportCheck;
    expect(check.whole.sessions).toEqual({ added: 1, existing: 7, doubtful: 0 });
  });

  it("would bring the same sessions at other instants if read in another zone", async () => {
    const [here, there] = [await read(), await read(TABLES, { timeZone: "Asia/Tokyo" })];
    expect(here.sessions[0].start - there.sessions[0].start).toBe(12 * HOUR);
  });
});
