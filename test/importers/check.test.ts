import { describe, expect, it } from "vitest";
import type { Engine } from "../../src/engine/engine";
import type { ImportPlan } from "../../src/history/plan";
import { checkImport, type ImportCheck, type ImportChoices } from "../../src/importers/index";
import { HOUR, MINUTE } from "../../src/shared/time";
import { T0 } from "../../src/testing/time";
import { ACCOUNT, engineWith, file, imported, type Play, play, reading } from "./kit";

const OTHER = "b".repeat(32);

const checked = async (engine: Engine, text: string, choices?: ImportChoices) =>
  (await checkImport(engine, await reading(text), choices)) as ImportCheck;

/** Play another source brought before, of the same account: a session of the file that crosses it is in doubt. */
const elsewhere = (appId: number, hoursAgo: number): ImportPlan => ({
  origin: "elsewhere",
  sessions: [
    {
      id: `e${hoursAgo}`,
      appId,
      account: ACCOUNT,
      start: T0 - hoursAgo * HOUR,
      end: T0 - hoursAgo * HOUR + 30 * MINUTE,
      activeMs: 30 * MINUTE,
    },
  ],
  days: [],
  totals: [],
  leftOut: [],
});

const GAMES = [
  { key: "moss", title: "Moss Valley", app: 1 },
  { key: "road", title: "Lantern Road", app: 2 },
  { key: "kiln", title: "Night Kiln" },
];

const mixed: Play[] = [
  play("a", 100),
  play("b", 90),
  play("c", 80),
  play("d", 70, { game: "road" }),
  play("e", 60, { game: "road" }),
  play("f", 50, { game: "kiln", minutes: 20 }),
  play("g", 40, { game: "kiln", minutes: 25 }),
  play("old", 24 * 800),
  play("ahead", -2, { game: "road" }),
  play("empty", 30, { minutes: 0 }),
];

async function mixedHistory() {
  const edition = await engineWith();
  await imported(edition.engine, file([play("a", 100), play("d", 70, { game: "road" })]));
  await edition.engine.importPlan(elsewhere(1, 90));
  return edition;
}

const sum = (check: ImportCheck, of: "added" | "existing" | "doubtful") =>
  check.games.reduce((n, game) => n + game.counts[of], 0);

describe("the check of an import", () => {
  it("counts what goes in, what is here and what is in doubt, whole and by game", async () => {
    const { engine } = await mixedHistory();
    const check = await checked(engine, file(mixed, { games: GAMES }));
    expect(check.whole.sessions).toEqual({ added: 2, existing: 2, doubtful: 1 });
    expect(check.games).toEqual([
      {
        appId: 1,
        name: "Moss Valley",
        sessions: 4,
        fileMs: 200 * MINUTE,
        counts: { added: 1, existing: 1, doubtful: 1 },
        time: {
          added: 50 * MINUTE,
          existing: 50 * MINUTE,
          doubtful: 50 * MINUTE,
          out: 50 * MINUTE,
        },
      },
      {
        appId: 2,
        name: "Lantern Road",
        sessions: 3,
        fileMs: 150 * MINUTE,
        counts: { added: 1, existing: 1, doubtful: 0 },
        time: { added: 50 * MINUTE, existing: 50 * MINUTE, doubtful: 0, out: 50 * MINUTE },
      },
    ]);
    expect(check.adds).toBe(true);
    expect(check.whyNot).toBeNull();
  });

  it("gives the period, the accounts and the games of what it matched", async () => {
    const { engine } = await mixedHistory();
    const { whole } = await checked(engine, file(mixed, { games: GAMES }));
    expect(whole).toMatchObject({
      from: T0 - 100 * HOUR,
      to: T0 - 60 * HOUR + 50 * MINUTE,
      accounts: [ACCOUNT],
      games: [1, 2],
    });
  });

  it("says everything that stays out, each with its reason", async () => {
    const { engine } = await mixedHistory();
    const check = await checked(engine, file(mixed, { games: GAMES }));
    expect(check.stayedOut).toEqual([
      { reason: "malformed", count: 1 },
      { reason: "future", count: 1 },
      { reason: "too-old", count: 1, activeMs: 50 * MINUTE },
      { reason: "doubtful", count: 1 },
      { reason: "to-link", count: 2 },
    ]);
  });

  it("lists the games to link with their sessions and time", async () => {
    const { engine } = await mixedHistory();
    const check = await checked(engine, file(mixed, { games: [...GAMES, { key: "idle" }] }));
    expect(check.toLink).toEqual([
      { key: "kiln", name: "Night Kiln", suggestions: [], sessions: 2, activeMs: 45 * MINUTE },
    ]);
  });

  it("agrees by game with the whole, also where the history keeps longer than two years", async () => {
    const { engine } = await engineWith({ retentionDays: 1000 });
    const older = [
      play("o1", 24 * 200),
      play("o2", 24 * 900, { game: "road" }),
      play("o3", 24 * 1100),
    ];
    await imported(engine, file([older[0]]));
    const check = await checked(engine, file([...mixed, ...older], { games: GAMES }));
    expect(check.whole.sessions).toEqual({ added: 7, existing: 1, doubtful: 0 });
    for (const of of ["added", "existing", "doubtful"] as const)
      expect(sum(check, of)).toBe(check.whole.sessions[of]);
    expect(check.stayedOut).toContainEqual({ reason: "too-old", count: 1, activeMs: 50 * MINUTE });
  });

  it("writes nothing and saves no restore point", async () => {
    const { engine, kv } = await mixedHistory();
    const before = JSON.stringify(kv.dump());
    const points = (await engine.restorePoints())?.length;
    await checked(engine, file(mixed, { games: GAMES }));
    expect(JSON.stringify(kv.dump())).toBe(before);
    expect((await engine.restorePoints())?.length).toBe(points);
  });
});

describe("an import that would add nothing", () => {
  it("says the file holds no session", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, file([]));
    expect(check).toMatchObject({
      adds: false,
      whyNot: "empty",
      games: [],
      stayedOut: [],
      notes: [],
    });
  });

  it("says everything is here already", async () => {
    const { engine } = await engineWith();
    const text = file([play("a", 30), play("b", 20, { game: "road" })]);
    await imported(engine, text);
    expect(await checked(engine, text)).toMatchObject({ adds: false, whyNot: "all-here" });
  });

  it("says what is not here stays out", async () => {
    const { engine } = await mixedHistory();
    const games = [GAMES[0], { key: "road", title: "Lantern Road" }];
    const text = file([play("a", 100), play("x", 90), play("y", 10, { game: "road" })], { games });
    const check = await checked(engine, text);
    expect(check).toMatchObject({ adds: false, whyNot: "all-out" });
    expect(check.stayedOut).toEqual([
      { reason: "doubtful", count: 1 },
      { reason: "to-link", count: 1 },
    ]);
  });
});

describe("whose play a file is", () => {
  const text = file([play("a", 30), play("b", 20)]);

  it("needs no note for the signed-in account", async () => {
    const { engine } = await engineWith();
    expect((await checked(engine, text)).notes).toEqual([]);
  });

  it("is said when the file names another account than the signed-in one", async () => {
    const { engine } = await engineWith({ account: OTHER });
    const check = await checked(engine, text);
    expect(check.notes).toEqual([{ code: "other-account", count: 2 }]);
    expect(check.whole.accounts).toEqual([ACCOUNT]);
  });

  it("is said when the history has play of other accounts and none of the file's", async () => {
    const { engine } = await engineWith({ account: OTHER });
    await engine.importPlan({
      ...elsewhere(2, 50),
      sessions: [{ ...elsewhere(2, 50).sessions[0], account: OTHER }],
    });
    expect((await checked(engine, text)).notes).toEqual([
      { code: "other-account", count: 2 },
      { code: "account-unseen", count: 2 },
    ]);
  });

  it("is said when the file names no account, and the play goes in with none", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, file([play("a", 30)], { owner: undefined }));
    expect(check.notes).toEqual([{ code: "no-account", count: 1 }]);
    expect(check.whole.accounts).toEqual([null]);
    expect(check.plan.sessions[0]).not.toHaveProperty("account");
  });

  it("is the account the user chose for a file that names none", async () => {
    const { engine } = await engineWith();
    const nameless = file([play("a", 30)], { owner: undefined });
    const check = await checked(engine, nameless, { account: ACCOUNT });
    expect(check.notes).toEqual([]);
    expect(check.whole.accounts).toEqual([ACCOUNT]);
  });

  it("stays the file's own account whatever the user chose", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, text, { account: OTHER });
    expect(check.whole.accounts).toEqual([ACCOUNT]);
  });
});

describe("what the source has that is not carried", () => {
  it("is told in notes, each with its count and the games' names", async () => {
    const { engine } = await engineWith();
    const text = file([play("a", 30)], {
      shelved: ["Moss Valley", "Lantern Road"],
      hidden: ["Night Kiln"],
    });
    expect((await checked(engine, text)).notes).toEqual([
      { code: "groups", count: 2, names: ["Moss Valley", "Lantern Road"] },
      { code: "hidden-there", count: 1, names: ["Night Kiln"] },
    ]);
  });

  it("names the first fifty games and still counts them all", async () => {
    const { engine } = await engineWith();
    const shelved = Array.from({ length: 60 }, (_, i) => `Game ${i}`);
    const [note] = (await checked(engine, file([play("a", 30)], { shelved }))).notes;
    expect(note).toMatchObject({ code: "groups", count: 60 });
    expect(note.names).toHaveLength(50);
  });

  it("stays out as a kind this version does not know, with its time", async () => {
    const { engine } = await engineWith();
    const plays = [play("a", 30), play("b", 20, { kind: "dream" }), play("c", 10, { kind: "nap" })];
    const check = await checked(engine, file(plays));
    expect(check.whole.sessions.added).toBe(1);
    expect(check.stayedOut).toEqual([{ reason: "unknown-kind", count: 2, activeMs: 100 * MINUTE }]);
  });
});
