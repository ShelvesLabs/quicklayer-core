import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkImport,
  HISTORY_IMPORTERS,
  type ImportCheck,
  type ImportDone,
  openImport,
  opensName,
  type ReadContext,
  readImport,
  recognizeImport,
  type SourceReading,
  storeImport,
  undoImport,
} from "../../src/importers/index";
import { source1 } from "../../src/importers/source-1";
import { HOUR, MINUTE, SECOND } from "../../src/shared/time";
import { ACCOUNT, engineWith, keepingTotals } from "./kit";

const folder = join(import.meta.dirname, "..", "fixtures", "importers", "source-1");
const EXPORT = readFileSync(join(folder, "export.json"), "utf8");
const TABLES = readFileSync(join(folder, "tables.json"), "utf8");

const RECIFE = "America/Recife";
const NUMBER: string = JSON.parse(EXPORT).steam_id;
const [TIDEBOUND, ATLAS, KILN, COMET, CRANE, ROAD] = [
  "910010",
  "910020",
  "3000000101",
  "910030",
  "3000000102",
  "910040",
];

type Row = Record<string, unknown>;
type Root = Record<string, never> & {
  sessions: Row[];
  manifest: Row;
  tables: Record<string, Row[]>;
};

/** The example with a change made to it. */
const edited = (text: string, change: (root: Root) => void): string => {
  const root = JSON.parse(text);
  change(root);
  return JSON.stringify(root);
};

/** The example with one row in the place of all its rows. */
const withRow = (row: Row, text = EXPORT) =>
  edited(text, (root) => {
    const rows = root.sessions ?? root.tables.play_time;
    rows.splice(0, rows.length, { ...rows[0], ...row });
  });

/** The database's tables as read where the program keeps them, in no backup. */
const LIVE = edited(TABLES, (root) => {
  const { steam_id, created_at } = root.manifest;
  Object.assign(root, { manifest: undefined, account: steam_id, copied_at: created_at });
});

const edition: ReadContext = {
  account: async (number) => (number === NUMBER ? ACCOUNT : null),
  shortcuts: async () => [],
  timeZone: RECIFE,
};

async function staged(text: string, more: Partial<ReadContext> = {}) {
  const open = openImport(text, source1);
  if (typeof open === "string") return open;
  const known = recognizeImport(open);
  return typeof known === "string" ? known : readImport(known, { ...edition, ...more });
}

const read = async (text: string, more: Partial<ReadContext> = {}) =>
  (await staged(text, more)) as SourceReading;

const at = (iso: string) => Date.parse(iso);
const session = (reading: SourceReading, id: string) =>
  reading.sessions.find((s) => s.id === id.padStart(32, "0"));

describe("the first source", () => {
  it("is the first this version reads, under an id that is not its name", () => {
    expect(HISTORY_IMPORTERS[0]).toBe(source1);
    expect(source1.origin).toBe("source-1");
    expect(source1.endings).toEqual([".json", ".zip", ".db"]);
    expect(source1.maxChars).toBe(16 * 1024 * 1024);
  });

  it("has only the files the program names as its exports suggested", () => {
    expect(source1.exportPrefix).toMatch(/^[\w-]+-$/);
    expect(HISTORY_IMPORTERS[1]).not.toHaveProperty("exportPrefix");
  });

  it("never opens the file where the program keeps a credential", () => {
    for (const name of ["r2.json", "R2.JSON", " r2.json"])
      expect(opensName(source1, name)).toBe(false);
    expect(opensName(source1, "history.json")).toBe(true);
  });
});

const NOT_IT = { format: "some-other-backup" };
const NO_LIST = { manifest: "manifest.json" };
const upTo = (last: number) => Array.from({ length: last }, (_, i) => ({ id: i + 1 }));

describe("recognizing its files", () => {
  const recognized = (text: string) => {
    const open = openImport(text, source1);
    return typeof open === "string" ? open : recognizeImport(open);
  };

  it("knows the export by its own version and the database by the last one it went through", () => {
    expect(recognized(EXPORT)).toMatchObject({ version: 1 });
    expect(recognized(TABLES)).toMatchObject({ version: 18 });
    expect(recognized(LIVE)).toMatchObject({ version: 18 });
  });

  it.each([
    ["another program's JSON", '{"format":"some-other-export","format_version":1,"sessions":[]}'],
    ["a JSON with no format, whatever it holds", '{"access_key":"AKIA","secret":"s3cr3t"}'],
    ["the program's summary by game", "game_id,name,total_seconds\n910010,Tidebound,3600\n"],
    ["a history file of this very package", '{"schema":2,"sessions":[],"daily":[]}'],
    ["a list", "[]"],
    ["the tables of another program's database", '{"format":"other-tables","tables":{}}'],
    ["a database that keeps no versions", '{"format":"source-1-tables","tables":{"play_time":[]}}'],
    ["a backup of another kind", edited(TABLES, (root) => Object.assign(root.manifest, NOT_IT))],
    ["a backup with no manifest to read", edited(TABLES, (root) => Object.assign(root, NO_LIST))],
  ])("refuses %s as not its own", (_, text) => {
    expect(recognized(text)).toBe("not-this-source");
  });

  it.each<[string, string, (root: Root) => void]>([
    ["the export in a later version", EXPORT, (root) => Object.assign(root, { format_version: 2 })],
    [
      "the export with its version as text",
      EXPORT,
      (root) => Object.assign(root, { format_version: "1" }),
    ],
    [
      "a backup in a later version",
      TABLES,
      (root) => Object.assign(root.manifest, { format_version: 2 }),
    ],
    ["an earlier database", TABLES, (root) => Object.assign(root.tables, { migration: upTo(16) })],
    ["a later database", LIVE, (root) => Object.assign(root.tables, { migration: upTo(19) })],
  ])("refuses %s as a version it does not know", (_, text, change) => {
    expect(recognized(edited(text, change))).toBe("unknown-version");
  });

  it("reads either database it knows, whatever the order of its versions", async () => {
    const older = edited(TABLES, (root) => {
      root.tables.migration = [...upTo(17).reverse(), { id: "18" }, { id: null }];
    });
    expect(recognized(older)).toMatchObject({ version: 17 });
    expect((await read(older)).sessions).toHaveLength(12);
  });

  it.each([
    ["no rows of play", EXPORT, { sessions: undefined }],
    ["its rows as something that is no list", EXPORT, { sessions: {} }],
    ["its games as something that is no list", EXPORT, { games: "none" }],
    ["its rules as something that is no list", EXPORT, { tracking_status: 3 }],
  ])("refuses a file with %s as damaged", async (_, text, change) => {
    expect(await staged(edited(text, (root) => Object.assign(root, change)))).toBe("damaged");
  });

  it.each([
    ["no table of play", { play_time: undefined }],
    ["its groups as something that is no list", { game_association: {} }],
  ])("refuses a database with %s as damaged", async (_, change) => {
    expect(await staged(edited(LIVE, (root) => Object.assign(root.tables, change)))).toBe(
      "damaged",
    );
  });

  it("refuses tables that are no tables as damaged", async () => {
    expect(await staged(edited(LIVE, (root) => Object.assign(root, { tables: [] })))).toBe(
      "damaged",
    );
  });

  it("refuses a file cut short as damaged", async () => {
    for (const end of [60, 2000, EXPORT.length - 2])
      expect(await staged(EXPORT.slice(0, end))).toBe("damaged");
  });

  it("reads a file that lacks all but its rows", async () => {
    const bare = edited(EXPORT, (root) => {
      for (const key of ["games", "associations", "tracking_status", "summary"])
        delete (root as Record<string, unknown>)[key];
    });
    const reading = await read(bare);
    expect(reading.sessions).toHaveLength(12);
    expect(reading.notes.map((note) => note.code)).toEqual(["local-time"]);
  });
});

describe("what the example brings", () => {
  it("is the play of six games, by the account the edition has for the file's number", async () => {
    const reading = await read(EXPORT);
    expect(reading).toMatchObject({ origin: "source-1", account: ACCOUNT, timeZone: RECIFE });
    expect(reading.takenAt).toBe(at("2026-10-15T00:30:00Z"));
    expect(reading.games.map((game) => [game.key, game.name, game.appId])).toEqual([
      [TIDEBOUND, "Tidebound", 910010],
      [ATLAS, "Ember Atlas", 910020],
      [KILN, "Night Kiln", null],
      [COMET, "Paper Comet", 910030],
      [CRANE, 'Folded "Paper", Crane', null],
      [ROAD, "Lantern Road", 910040],
    ]);
    expect(reading.sessions).toHaveLength(12);
  });

  it("keeps the account's number nowhere", async () => {
    const reading = await read(EXPORT);
    const { engine } = await engineWith();
    const check = (await checkImport(engine, reading)) as ImportCheck;
    expect(JSON.stringify([reading, check])).not.toContain(NUMBER);
  });

  it("names its program nowhere in what it brings", async () => {
    const { engine } = await engineWith();
    const check = (await checkImport(engine, await read(EXPORT))) as ImportCheck;
    const [word] = source1.name.split(" ");
    expect(JSON.stringify(check).toLowerCase()).not.toContain(word.toLowerCase());
  });

  it("turns a row with its instant into a session, field by field", async () => {
    expect(session(await read(EXPORT), "1")).toEqual({
      id: "1".padStart(32, "0"),
      game: TIDEBOUND,
      device: "5f".repeat(16),
      start: at("2026-10-10T23:00:00Z"),
      end: at("2026-10-11T00:00:00Z"),
      activeMs: HOUR,
    });
  });

  it("leaves the two rows of a play that crossed midnight as two sessions", async () => {
    const reading = await read(EXPORT);
    expect(session(reading, "3")).toMatchObject({ end: at("2026-10-13T03:00:00Z") });
    expect(session(reading, "4")).toMatchObject({ start: at("2026-10-13T03:00:00Z") });
  });

  it("keeps every device's sessions, each under its own", async () => {
    const reading = await read(EXPORT);
    expect(new Set(reading.sessions.map((s) => s.device))).toEqual(
      new Set(["5f".repeat(16), "c3".repeat(16), undefined]),
    );
    expect(session(reading, "5")).toMatchObject({ device: "c3".repeat(16) });
  });

  it("reads a row with only a local time in the import's zone, and marks it", async () => {
    const reading = await read(EXPORT);
    const local = session(reading, "8");
    expect(local).toEqual({
      id: "8".padStart(32, "0"),
      game: COMET,
      start: at("2026-09-20T22:30:00Z"),
      end: at("2026-09-20T23:15:00Z"),
      activeMs: 45 * MINUTE,
      flags: { startUncertain: true, endUncertain: true },
    });
    expect(reading.notes[0]).toEqual({ code: "local-time", count: 1, timeZone: RECIFE });
  });

  it("leaves that row out, counted, where no zone can be read", async () => {
    const reading = await read(EXPORT, { timeZone: undefined });
    expect(reading.sessions).toHaveLength(11);
    expect(reading.leftOut).toContainEqual({ reason: "unplaced", count: 1 });
  });

  it("gives no id to the session whose row has none", async () => {
    const nameless = (await read(EXPORT)).sessions.filter((s) => s.id === undefined);
    expect(nameless).toMatchObject([{ game: ATLAS, start: at("2026-10-05T21:00:00Z") }]);
  });

  it("ends a session at the start of the next where the program rounded past it", async () => {
    const reading = await read(EXPORT);
    expect(session(reading, "f")).toMatchObject({
      end: at("2026-10-14T23:50:00Z"),
      activeMs: 50 * MINUTE,
    });
  });

  it("sums the user's changes to a total by game, and makes no session of them", async () => {
    const reading = await read(EXPORT);
    expect(reading.totals).toEqual([
      { game: TIDEBOUND, activeMs: 2 * HOUR },
      { game: ATLAS, activeMs: -10 * MINUTE },
      { game: ROAD, activeMs: HOUR },
    ]);
    for (const id of ["b", "c", "d"]) expect(session(reading, id)).toBeUndefined();
    expect(reading.sessions.some((s) => s.game === ROAD)).toBe(false);
  });

  it("leaves out a row of a kind it does not know, with its time", async () => {
    const reading = await read(EXPORT);
    expect(session(reading, "e")).toBeUndefined();
    expect(reading.leftOut).toContainEqual({
      reason: "unknown-kind",
      count: 1,
      activeMs: 30 * MINUTE,
    });
  });

  it("tells what the program has that is not carried, and the hidden games that will show", async () => {
    expect((await read(EXPORT)).notes.slice(1)).toEqual([
      { code: "groups", count: 2, names: ["Night Kiln", 'Folded "Paper", Crane'] },
      {
        code: "rules",
        count: 4,
        names: ["Paper Comet", "Night Kiln", "Lantern Road", "Quiet Harbor"],
      },
      { code: "finished", count: 1, names: ["Ember Atlas"] },
      { code: "hidden-there", count: 2, names: ["Night Kiln", "Lantern Road"] },
    ]);
  });
});

describe("the database's tables", () => {
  it("bring the same as the export of the same history, from a backup or from the device", async () => {
    const exported = await read(EXPORT);
    expect(await read(TABLES)).toEqual(exported);
    expect(await read(LIVE)).toEqual(exported);
  });

  it("are the ones the importer asks for, and no column more", () => {
    const { tables = {} } = source1.database ?? {};
    const held: Root["tables"] = JSON.parse(TABLES).tables;
    expect(Object.keys(held)).toEqual(Object.keys(tables));
    const columns = Object.entries(held).flatMap(([table, rows]) =>
      rows.map((row) => [table, Object.keys(row)] as const),
    );
    for (const [table, taken] of columns) expect(tables[table]).toEqual(taken);
  });

  it("come with the account and the date the edition gives where no backup tells them", async () => {
    const reading = await read(LIVE);
    expect(reading).toMatchObject({ account: ACCOUNT, takenAt: at("2026-10-15T00:30:00Z") });
    const bare = edited(LIVE, (root) => Object.assign(root, { account: undefined, copied_at: 7 }));
    const unsigned = await read(bare);
    expect(unsigned).not.toHaveProperty("account");
    expect(unsigned).not.toHaveProperty("takenAt");
  });

  it("add nothing after the export went in, nor the export after them", async () => {
    for (const [first, second] of [
      [EXPORT, TABLES],
      [TABLES, EXPORT],
    ]) {
      const { engine } = await engineWith();
      const keepTimeZone = async () => true;
      const check = (await checkImport(engine, await read(first))) as ImportCheck;
      await storeImport(engine, check, { keepTimeZone });
      const again = (await checkImport(engine, await read(second))) as ImportCheck;
      expect(again.whole.sessions.added).toBe(0);
      expect(again.whole.sessions.existing).toBe(check.whole.sessions.added);
    }
  });
});

describe("one row of its play", () => {
  const only = async (row: Record<string, unknown>, text = EXPORT) => read(withRow(row, text));

  it.each([EXPORT, TABLES])(
    "keeps the fraction of its seconds to the millisecond",
    async (text) => {
      const reading = await only({ duration: 1234.5678 }, text);
      expect(reading.sessions[0].activeMs).toBe(1_234_568);
      const change = await only({ duration: -0.25, migrated: "manually-changed" }, text);
      expect(change.totals).toEqual([{ game: TIDEBOUND, activeMs: -250 }]);
    },
  );

  it("ignores the offset it was written with: it is the one at the end of the play", async () => {
    const [here, there] = [await only({ tz_offset_min: -180 }), await only({ tz_offset_min: 540 })];
    expect(there.sessions).toEqual(here.sessions);
  });

  it("reads a row with an instant and no local time", async () => {
    const [played] = (await only({ date_time: null })).sessions;
    expect(played.start).toBe(at("2026-10-10T23:00:00Z"));
  });

  it("tells apart two rows whose ids differ only at their end", async () => {
    const pair = edited(EXPORT, (root) => {
      const [first] = root.sessions;
      const id = (end: string) => `e5e5e5e5e5e5e5e5e5e5e5e5e5e5${end}`;
      root.sessions = [
        { ...first, session_id: id("0000"), duration: 600 },
        { ...first, session_id: id("0001"), started_at_utc: 1791673800, duration: 900 },
      ];
    });
    const { sessions } = await read(pair);
    expect(sessions.map((s) => s.id?.slice(-4))).toEqual(["0000", "0001"]);
    expect(sessions.map((s) => s.activeMs)).toEqual([10 * MINUTE, 15 * MINUTE]);
  });

  it("uses the local time only where there is no instant", async () => {
    const reading = await only({ date_time: "2001-01-01T00:00:00" });
    expect(reading.sessions[0].start).toBe(at("2026-10-10T23:00:00Z"));
    expect(reading.sessions[0]).not.toHaveProperty("flags");
    expect(reading).not.toHaveProperty("timeZone");
  });

  it("takes an empty id or device for none", async () => {
    const [bare] = (await only({ session_id: "", device_id: "" })).sessions;
    expect(bare).not.toHaveProperty("id");
    expect(bare).not.toHaveProperty("device");
  });

  it("takes the game's name from the list of games where the row has none", async () => {
    const reading = await only({ game_name: "" });
    expect(reading.games).toMatchObject([{ key: TIDEBOUND, name: "Tidebound" }]);
  });

  it("reads a game's number written with zeros before it as the same game", async () => {
    expect((await only({ game_id: "000910010" })).games).toMatchObject([{ key: TIDEBOUND }]);
  });

  it("has a game past any app id to link", async () => {
    const [game] = (await only({ game_id: "12345678901234567890", game_name: "Far Away" })).games;
    expect(game).toMatchObject({ key: "12345678901234567890", name: "Far Away", appId: null });
  });

  it.each([
    ["a time that is no number", { duration: "3600" }],
    ["no time", { duration: 0 }],
    ["a time below zero", { duration: -5 }],
    ["an instant that is no whole number", { started_at_utc: 1796943600.5 }],
    ["an instant written as text", { started_at_utc: "1796943600" }],
    ["a game that is no number", { game_id: "tidebound" }],
    ["no game", { game_id: null }],
    ["no start at all", { started_at_utc: null, date_time: null }],
    ["a local time that is no date", { started_at_utc: null, date_time: "last night" }],
  ])("is not understood with %s", async (_, wrong) => {
    const reading = await only(wrong);
    expect(reading.sessions).toEqual([]);
    expect(reading.leftOut).toEqual([{ reason: "malformed", count: 1 }]);
  });

  it("is not understood when it is no row at all, and the others go on", async () => {
    const mixed = edited(EXPORT, (root) => {
      root.sessions.splice(1, 0, "row" as never, null as never, 7 as never);
    });
    const reading = await read(mixed);
    expect(reading.sessions).toHaveLength(12);
    expect(reading.leftOut).toContainEqual({ reason: "malformed", count: 3 });
  });

  it("is a change to a total even when its time is zero or below", async () => {
    const reading = await only({ duration: -5400, migrated: "manually-changed" });
    expect(reading.totals).toEqual([{ game: TIDEBOUND, activeMs: -90 * MINUTE }]);
    expect(reading.sessions).toEqual([]);
  });

  it("is not understood as a change to a total with a time that is no number", async () => {
    const reading = await only({ duration: null, migrated: "manually-changed" });
    expect(reading.totals).toEqual([]);
    expect(reading.leftOut).toEqual([{ reason: "malformed", count: 1 }]);
  });
});

describe("whose file it is and when it was made", () => {
  const head = (change: Record<string, unknown>) =>
    read(edited(EXPORT, (root) => Object.assign(root, change)));

  it.each([
    ["no number", { steam_id: undefined }],
    ["a number written as one", { steam_id: 42 }],
    ["a text that is no number", { steam_id: "someone" }],
  ])("has no account with %s for it", async (_, change) => {
    expect(await head(change)).not.toHaveProperty("account");
  });

  it("has no account when the edition does not take the number", async () => {
    expect(await read(EXPORT, { account: async () => null })).not.toHaveProperty("account");
  });

  it.each([
    ["no date", { exported_at: undefined }],
    ["a date that is none", { exported_at: "soon" }],
  ])("does not say when it was made with %s", async (_, change) => {
    expect(await head(change)).not.toHaveProperty("takenAt");
  });

  it("reads the date of a backup from its own key", async () => {
    expect((await read(TABLES)).takenAt).toBe(at("2026-10-15T00:30:00Z"));
  });
});

describe("the order of its rows", () => {
  it("changes nothing of what an import does", async () => {
    const backwards = edited(EXPORT, (root) => {
      root.sessions.reverse();
    });
    const checks = [];
    for (const text of [EXPORT, backwards]) {
      const { engine } = await engineWith();
      checks.push((await checkImport(engine, await read(text))) as ImportCheck);
    }
    const [straight, turned] = checks;
    const { from, to, sessions } = straight.whole;
    expect(turned.whole).toMatchObject({ from, to, sessions });
    expect([...turned.whole.games].sort()).toEqual([...straight.whole.games].sort());
    expect(turned.games).toEqual(expect.arrayContaining([...straight.games]));
    expect(turned.totals).toEqual(expect.arrayContaining([...straight.totals]));
    expect(turned.stayedOut).toEqual(straight.stayedOut);
  });
});

describe("the example through an import", () => {
  const keepTimeZone = async () => true;

  it("is previewed whole: what goes in, the doubt, the games to link and the earlier time", async () => {
    const { engine } = await engineWith();
    const check = (await checkImport(keepingTotals(engine), await read(EXPORT))) as ImportCheck;
    expect(check.whole.sessions).toEqual({ added: 9, existing: 0, doubtful: 1 });
    expect(check.games.map((game) => [game.name, game.sessions, game.counts.added])).toEqual([
      ["Tidebound", 6, 5],
      ["Ember Atlas", 3, 3],
      ["Paper Comet", 1, 1],
    ]);
    expect(check.toLink.map((game) => [game.name, game.number, game.sessions])).toEqual([
      ["Night Kiln", 3000000101, 1],
      ['Folded "Paper", Crane', 3000000102, 1],
    ]);
    expect(check.totals.map((total) => [total.name, total.activeMs, total.outcome])).toEqual([
      ["Tidebound", 2 * HOUR, "new"],
      ["Ember Atlas", -10 * MINUTE, "new"],
      ["Lantern Road", HOUR, "new"],
    ]);
    expect(check.stayedOut).toEqual([
      { reason: "unknown-kind", count: 1, activeMs: 30 * MINUTE },
      { reason: "rounding", count: 1, activeMs: SECOND },
      { reason: "doubtful", count: 1 },
      { reason: "to-link", count: 2 },
    ]);
    expect(check).toMatchObject({ adds: true, timeZone: RECIFE });
  });

  it("goes in under this device's shortcut of the same number and name", async () => {
    const { engine } = await engineWith();
    const shortcuts = async () => [{ appId: 3000000101, name: "night kiln" }];
    const check = (await checkImport(engine, await read(EXPORT, { shortcuts }))) as ImportCheck;
    expect(check.toLink.map((game) => game.key)).toEqual([CRANE]);
    expect(check.whole.sessions.added).toBe(10);
  });

  it("is stored once, comes again with nothing to add, and is undone", async () => {
    const { engine } = await engineWith();
    const check = (await checkImport(engine, await read(EXPORT))) as ImportCheck;
    const done = (await storeImport(engine, check, { keepTimeZone })) as ImportDone;
    expect(done.report).toMatchObject({ sessions: 9, doubtful: 1 });
    const again = (await checkImport(engine, await read(EXPORT))) as ImportCheck;
    expect(again.whole.sessions).toEqual({ added: 0, existing: 9, doubtful: 1 });
    expect(await undoImport(engine, done)).toBe("restored");
    expect(engine.historyView()?.view.sessions).toEqual([]);
  });

  it("has every session it brings before now, with none left out by the history", async () => {
    const { engine } = await engineWith();
    const check = (await checkImport(engine, await read(EXPORT))) as ImportCheck;
    expect(check.whole.to).toBe(at("2026-10-15T00:10:00Z"));
    expect(check.whole.leftOut).toEqual([]);
  });
});
