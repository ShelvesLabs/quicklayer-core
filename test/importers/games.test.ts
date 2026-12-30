import { describe, expect, it } from "vitest";
import type { Engine } from "../../src/engine/engine";
import {
  checkImport,
  type ImportCheck,
  type ImportChoices,
  type ImportDone,
  type LibraryShortcut,
  storeImport,
} from "../../src/importers/index";
import { MINUTE } from "../../src/shared/time";
import { engineWith, file, play, reading } from "./kit";

const KILN = 3_000_000_001;
const ATLAS = 3_000_000_002;
const HERE = 2_900_000_007;

const game = (key: string, title: string | undefined, app?: number) => ({ key, title, app });

const games = (text: string, shortcuts: readonly LibraryShortcut[] | null = []) =>
  reading(text, { shortcuts: async () => shortcuts }).then((read) => read.games);

const one = (key: string, title: string | undefined, app?: number) =>
  file([play("a", 30, { game: key })], { games: [game(key, title, app)] });

describe("a game the store sells", () => {
  it("goes in under its app id, in this device's library or not, with the file's name", async () => {
    expect(await games(one("moss", "Moss Valley", 440))).toEqual([
      { key: "moss", name: "Moss Valley", number: 440, appId: 440 },
    ]);
  });

  it("needs no library to answer", async () => {
    expect(await games(one("moss", "Moss Valley", 440), null)).toMatchObject([{ appId: 440 }]);
  });
});

describe("a shortcut of the file", () => {
  it("goes in under its number when this device has it with the same name", async () => {
    const shortcuts = [{ appId: KILN, name: "  night KILN " }];
    expect(await games(one("kiln", "Night Kiln", KILN), shortcuts)).toMatchObject([
      { key: "kiln", appId: KILN },
    ]);
  });

  it("is to link when this device has its number under another name", async () => {
    const shortcuts = [{ appId: KILN, name: "Emulator" }];
    expect(await games(one("kiln", "Night Kiln", KILN), shortcuts)).toEqual([
      { key: "kiln", name: "Night Kiln", number: KILN, appId: null, suggestions: [KILN] },
    ]);
  });

  it("is to link when this device has its name under another number", async () => {
    const shortcuts = [{ appId: HERE, name: "Night Kiln" }];
    expect(await games(one("kiln", "Night Kiln", KILN), shortcuts)).toMatchObject([
      { appId: null, suggestions: [HERE] },
    ]);
  });

  it("suggests the shortcut of its number first, then those of its name", async () => {
    const shortcuts = [
      { appId: HERE, name: "night kiln" },
      { appId: ATLAS, name: "Ember Atlas" },
      { appId: KILN, name: "Emulator" },
      { appId: HERE + 1, name: "Night Kiln" },
    ];
    const [kiln] = await games(one("kiln", "Night Kiln", KILN), shortcuts);
    expect(kiln).toMatchObject({ appId: null, suggestions: [KILN, HERE, HERE + 1] });
  });

  it("is to link with nothing suggested when this device has neither", async () => {
    const shortcuts = [{ appId: ATLAS, name: "Ember Atlas" }];
    expect(await games(one("kiln", "Night Kiln", KILN), shortcuts)).toMatchObject([
      { appId: null, suggestions: [] },
    ]);
  });

  it("is to link, whatever its name, until the client's library has answered", async () => {
    expect(await games(one("kiln", "Night Kiln", KILN), null)).toMatchObject([
      { appId: null, suggestions: [] },
    ]);
  });

  it("with no name is never the one here, and shows its number", async () => {
    const shortcuts = [{ appId: KILN, name: "" }];
    expect(await games(one("kiln", undefined, KILN), shortcuts)).toEqual([
      { key: "kiln", number: KILN, appId: null, suggestions: [KILN] },
    ]);
  });
});

describe("a number that is no app id", () => {
  it.each([4_294_967_296, 0, -5, 12.5])("is to link: %d", async (app) => {
    expect(await games(one("odd", "Odd One", app))).toMatchObject([
      { key: "odd", number: app, appId: null },
    ]);
  });

  it("is to link when the file gives none", async () => {
    expect(await games(one("odd", "Odd One"))).toEqual([
      { key: "odd", name: "Odd One", appId: null, suggestions: [] },
    ]);
  });
});

describe("linking the games of a file", () => {
  const text = file(
    [
      play("a", 40, { game: "kiln" }),
      play("b", 30, { game: "kiln" }),
      play("c", 20, { game: "twin" }),
      play("d", 10),
    ],
    {
      games: [
        game("moss", "Moss Valley", 1),
        game("kiln", "Night Kiln", KILN),
        game("twin", "Night Kiln", ATLAS),
      ],
    },
  );
  const shortcuts = async () => [{ appId: HERE, name: "Night Kiln" }];
  const checked = async (engine: Engine, choices?: ImportChoices) =>
    (await checkImport(engine, await reading(text, { shortcuts }), choices)) as ImportCheck;

  it("takes no suggestion by itself", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine);
    expect(check.whole.sessions.added).toBe(1);
    expect(check.toLink).toEqual([
      {
        key: "kiln",
        name: "Night Kiln",
        number: KILN,
        suggestions: [HERE],
        sessions: 2,
        activeMs: 100 * MINUTE,
      },
      {
        key: "twin",
        name: "Night Kiln",
        number: ATLAS,
        suggestions: [HERE],
        sessions: 1,
        activeMs: 50 * MINUTE,
      },
    ]);
    expect(check.stayedOut).toEqual([{ reason: "to-link", count: 3 }]);
  });

  it("brings a game in under the one the user picked", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, { links: { kiln: HERE } });
    expect(check.whole.sessions.added).toBe(3);
    expect(check.games).toContainEqual({
      appId: HERE,
      name: "Night Kiln",
      sessions: 2,
      fileMs: 100 * MINUTE,
      counts: { added: 2, existing: 0, doubtful: 0 },
      time: { added: 100 * MINUTE, existing: 0, doubtful: 0, out: 0 },
    });
    expect(check.toLink.map((g) => g.key)).toEqual(["twin"]);
  });

  it("links two games of one name apart", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, { links: { kiln: HERE, twin: 7 } });
    expect(check.games.map((g) => [g.appId, g.sessions])).toEqual([
      [HERE, 2],
      [7, 1],
      [1, 1],
    ]);
    expect(check.toLink).toEqual([]);
  });

  it("leaves a game that has its app id where it is", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, { links: { moss: 99 } });
    expect(check.games.map((g) => g.appId)).toEqual([1]);
  });

  it.each([0, 1.5, 4_294_967_296])("takes no link to %d", async (appId) => {
    const { engine } = await engineWith();
    const check = await checked(engine, { links: { kiln: appId } });
    expect(check.toLink.map((g) => g.key)).toEqual(["kiln", "twin"]);
  });

  it("leaves out the game with no link, and the report says so", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, { links: { kiln: HERE } });
    const done = (await storeImport(engine, check)) as ImportDone;
    expect(done.report.sessions).toBe(3);
    expect(done.stayedOut).toEqual([{ reason: "to-link", count: 1 }]);
    expect(
      engine
        .historyView()
        ?.view.sessions.map((s) => s.appId)
        .sort(),
    ).toEqual([1, HERE, HERE]);
  });

  it("adds nothing of a game linked before when its file comes again", async () => {
    const { engine } = await engineWith();
    await storeImport(engine, await checked(engine, { links: { kiln: HERE } }));
    const again = await checked(engine, { links: { kiln: HERE } });
    expect(again.whole.sessions).toEqual({ added: 0, existing: 3, doubtful: 0 });
  });
});

describe("the report of an import", () => {
  it("repeats what stayed out, with the doubt as the history counted it when it wrote", async () => {
    const { engine } = await engineWith();
    const text = file([play("a", 30), play("b", 20), play("x", 10, { minutes: 0 })]);
    const check = (await checkImport(engine, await reading(text))) as ImportCheck;
    expect(check.stayedOut).toEqual([{ reason: "malformed", count: 1 }]);
    await engine.importPlan({
      ...check.plan,
      origin: "elsewhere",
      sessions: [{ ...check.plan.sessions[0], id: "e" }],
    });
    const done = (await storeImport(engine, check)) as ImportDone;
    expect(done.report).toMatchObject({ sessions: 1, doubtful: 1 });
    expect(done.stayedOut).toEqual([
      { reason: "malformed", count: 1 },
      { reason: "doubtful", count: 1 },
    ]);
  });
});
