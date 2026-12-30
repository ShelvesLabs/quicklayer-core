import { describe, expect, it } from "vitest";
import { MAX_PLAN_ITEMS } from "../../src/history/plan";
import {
  checkImport,
  type HistoryImporter,
  type ImportCheck,
  namedNote,
  openImport,
  readImport,
  recognizeImport,
  type SourceRows,
} from "../../src/importers/index";
import { MINUTE } from "../../src/shared/time";
import { T0 } from "../../src/testing/time";
import { context, engineWith, file, notebook, type Play, play, reading, roomy } from "./kit";

/** One short play every ten minutes, back from now. */
const many = (count: number, game = (_: number) => "moss"): Play[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    game: game(i),
    began: T0 - (i + 1) * 10 * MINUTE,
    minutes: 6,
  }));

const staged = async (text: string, importer: HistoryImporter = roomy) => {
  const open = openImport(text, importer);
  if (typeof open === "string") return open;
  const known = recognizeImport(open);
  return typeof known === "string" ? known : readImport(known, context);
};

/** An importer that hands over the rows given, whatever the text. */
const handing = (rows: () => SourceRows): HistoryImporter => ({
  ...notebook,
  recognize: () => ({ version: 2, rows }),
});

const rows = (more: Partial<SourceRows>): SourceRows => ({
  games: [{ key: "moss", name: "Moss Valley", appId: 1 }],
  sessions: [],
  totals: [],
  malformed: 0,
  ...more,
});

describe("a file past what one import takes", () => {
  it("is refused whole when it is longer than its importer reads", async () => {
    const text = file(many(200));
    expect(text.length).toBeGreaterThan(notebook.maxChars);
    expect(await staged(text, notebook)).toBe("too-large");
  });

  it("is refused whole with more sessions and changes to totals than the limit", async () => {
    const fixes = [{ game: "moss", minutes: 1 }];
    expect(await staged(file(many(MAX_PLAN_ITEMS), { fixes }))).toBe("too-many");
  });

  it("is read with exactly as many as the limit", async () => {
    const fixes = [{ game: "moss", minutes: 1 }];
    const read = await staged(file(many(MAX_PLAN_ITEMS - 1), { fixes }));
    expect(read).toMatchObject({ origin: "notebook" });
    expect(typeof read === "string" ? [] : read.sessions).toHaveLength(MAX_PLAN_ITEMS - 1);
  });

  it("is refused whole when the history has no room for what it adds", async () => {
    const { engine, kv } = await engineWith();
    const before = JSON.stringify(kv.dump());
    expect(await checkImport(engine, await reading(file(many(3000))))).toBe("too-large");
    expect(JSON.stringify(kv.dump())).toBe(before);
  });

  it("is checked by game all the same when it is large and fits", async () => {
    const { engine } = await engineWith({ retentionDays: 365 });
    const keys = Array.from({ length: 150 }, (_, i) => `g${i}`);
    const games = keys.map((key, i) => ({ key, title: `Game ${i}`, app: 1000 + i }));
    const plays = many(8_000, (i) => keys[i % keys.length]);
    const check = (await checkImport(engine, await reading(file(plays, { games })))) as ImportCheck;
    expect(check.whole.sessions.added).toBe(8_000);
    expect(check.games).toHaveLength(150);
    expect(check.games.reduce((n, game) => n + game.counts.added, 0)).toBe(8_000);
  });
});

describe("a file that breaks its importer", () => {
  const broken = (): never => {
    throw new Error("the secret of the file");
  };

  it("is refused as damaged when it cannot be told, with nothing of what broke", async () => {
    expect(await staged("{}", { ...notebook, recognize: broken })).toBe("damaged");
  });

  it("is refused as damaged when its rows cannot be read", async () => {
    expect(await staged("{}", handing(broken))).toBe("damaged");
  });

  it.each([
    ["brackets nested past any reader", "[".repeat(200_000)],
    ["the same with the program's mark in it", `{"app":"notebook","plays":${"[".repeat(200_000)}`],
  ])("is refused, not thrown, for %s", async (_, text) => {
    expect(["not-this-source", "damaged"]).toContain(await staged(text));
  });
});

describe("rows that do not check", () => {
  const sessionsOf = async (more: Partial<SourceRows>) => {
    const read = await staged(
      "{}",
      handing(() => rows(more)),
    );
    if (typeof read === "string") throw new Error(read);
    return read;
  };
  const good = { game: "moss", id: "a", start: T0 - 60 * MINUTE, activeMs: 30 * MINUTE };

  it.each([
    ["of a game the file does not name", { game: "ghost" }],
    ["with a time that is no whole number", { activeMs: 1.5 }],
    ["with no time", { activeMs: 0 }],
    ["with a time past any number", { activeMs: Number.POSITIVE_INFINITY }],
    ["with a time that is none", { activeMs: Number.NaN }],
    ["that started before the epoch", { start: -1 }],
    ["with a start that is no instant", { start: 1e300 }],
    ["with neither an instant nor a local time", { start: undefined }],
    ["whose id is no text", { id: 7 as unknown as string }],
    ["whose device is no text", { device: {} as unknown as string }],
  ])("count a session %s as not understood, and the others go on", async (_, wrong) => {
    const read = await sessionsOf({ sessions: [good, { ...good, id: "b", ...wrong }] });
    expect(read.sessions.map((s) => s.id)).toEqual(["a"]);
    expect(read.leftOut).toEqual([{ reason: "malformed", count: 1 }]);
  });

  it.each([
    ["of a game the file does not name", { game: "ghost", activeMs: MINUTE }],
    ["that is no whole number", { game: "moss", activeMs: 0.5 }],
    ["that is none", { game: "moss", activeMs: Number.NaN }],
  ])("count a change to a total %s as not understood", async (_, wrong) => {
    const read = await sessionsOf({ totals: [{ game: "moss", activeMs: 5 * MINUTE }, wrong] });
    expect(read.totals).toEqual([{ game: "moss", activeMs: 5 * MINUTE }]);
    expect(read.leftOut).toEqual([{ reason: "malformed", count: 1 }]);
  });

  it("add to what the importer itself did not understand", async () => {
    const read = await sessionsOf({ sessions: [{ ...good, game: "ghost" }], malformed: 4 });
    expect(read.leftOut).toEqual([{ reason: "malformed", count: 5 }]);
  });

  it("trim a game's name and cut it at 500 characters", async () => {
    const games = [
      { key: "moss", name: `  ${"M".repeat(600)}  `, appId: 1 },
      { key: "road", name: "   ", appId: 2 },
    ];
    const read = await sessionsOf({ games });
    expect(read.games[0].name).toBe("M".repeat(500));
    expect(read.games[1]).not.toHaveProperty("name");
  });

  it("keep a game's name on one line, with nothing that turns the text around it", async () => {
    const games = [
      { key: "moss", name: "Moss\n\tValley\u0000 \u202egnp.\u2069", appId: 1 },
      { key: "road", name: "Café 夜 👩‍🚀", appId: 2 },
    ];
    const read = await sessionsOf({ games, notes: namedNote("groups", ["Moss\u2028Valley"]) });
    expect(read.games.map((game) => game.name)).toEqual(["Moss Valley  gnp.", "Café 夜 👩‍🚀"]);
    expect(read.notes).toEqual([{ code: "groups", count: 1, names: ["Moss Valley"] }]);
  });

  it("take a number that is none for no number at all", async () => {
    const games = [{ key: "moss", name: "Moss Valley", appId: "1" as unknown as number }];
    expect((await sessionsOf({ games })).games).toEqual([
      { key: "moss", name: "Moss Valley", appId: null, suggestions: [] },
    ]);
  });
});

describe("a file told from its first characters", () => {
  it("is refused the same however much of it is there", async () => {
    const whole = file([play("a", 30), play("b", 20)]);
    for (const end of [1, 10, 40, 120, whole.length - 1])
      expect(["not-this-source", "damaged"]).toContain(await staged(whole.slice(0, end)));
    expect(await staged(whole.slice(0, 12))).toBe("not-this-source");
    expect(await staged(whole.slice(0, 40))).toBe("damaged");
  });
});
