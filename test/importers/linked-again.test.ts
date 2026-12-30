import { describe, expect, it } from "vitest";
import type { Engine } from "../../src/engine/engine";
import {
  checkImport,
  type ImportCheck,
  type ImportChoices,
  storeImport,
  totalChecks,
} from "../../src/importers/index";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import type { EarlierTime } from "../../src/history/earlier";
import { T0 } from "../../src/testing/time";
import { ACCOUNT, engineWith, file, keepingTotals, type Play, play, reading } from "./kit";

const KILN = 3_000_000_101;
const GAMES = [
  { key: "kiln", title: "Night Kiln", app: KILN },
  { key: "moss", title: "Moss Valley", app: 1 },
];
const [HERE, THERE] = [2_999_000_001, 2_999_000_002];

const nameless = (plays: readonly Play[]) => plays.map(({ id: _, ...rest }) => rest);
const kiln = (id: string, hoursAgo: number, minutes: number) =>
  play(id, hoursAgo, { game: "kiln", minutes });

const checked = async (engine: Engine, text: string, choices: ImportChoices) =>
  (await checkImport(engine, await reading(text), choices)) as ImportCheck;

async function brought(engine: Engine, text: string, choices: ImportChoices) {
  const check = await checked(engine, text, choices);
  await storeImport(engine, check);
  return check;
}

function heldMinutes(engine: Engine): number {
  const { sessions = [], daily = [] } = engine.historyView()?.view ?? {};
  return [...sessions, ...daily].reduce((sum, r) => sum + r.activeMs, 0) / MINUTE;
}

const doubtful = (check: ImportCheck) => check.edited.map(({ here }) => here.appId);

describe("a shortcut linked to one game, then to another", () => {
  const plays = [kiln("a", 40, 60), kiln("b", 20, 30), play("c", 10)];
  const days = [kiln("a", 24 * 50, 60), kiln("b", 24 * 45, 30), kiln("d", 24 * 45 - 3, 20)];
  const all = (list: readonly Play[]) => file(list, { games: GAMES, written: T0 });

  it("is told as here already by its ids, whole and by game", async () => {
    const { engine } = await engineWith();
    await brought(engine, all(plays), { links: { kiln: HERE } });
    const again = await checked(engine, all(plays), { links: { kiln: THERE } });
    expect(again.sessions).toEqual({ added: 0, existing: 3, doubtful: 0 });
    expect(again.time).toEqual({ added: 0, existing: 140 * MINUTE, doubtful: 0, out: 0 });
    expect(again.games.map((game) => [game.appId, game.counts.existing])).toEqual([
      [THERE, 2],
      [1, 1],
    ]);
    expect(again).toMatchObject({ adds: false, whyNot: "all-here" });
  });

  it("is in doubt with no ids, beside what went to the other game", async () => {
    const { engine } = await engineWith();
    const text = all(nameless(plays));
    await brought(engine, text, { links: { kiln: HERE } });
    const again = await brought(engine, text, { links: { kiln: THERE } });
    expect(again.sessions).toEqual({ added: 0, existing: 1, doubtful: 2 });
    expect(doubtful(again)).toEqual([HERE, HERE]);
    expect(heldMinutes(engine)).toBe(140);
  });

  it.each([
    ["with ids", all(days)],
    ["with no ids", all(nameless(days))],
  ])("is in doubt once the history keeps only its days, %s", async (_, text) => {
    const { engine } = await engineWith();
    await brought(engine, text, { links: { kiln: HERE } });
    expect(engine.historyView()?.view.sessions).toEqual([]);
    const again = await brought(engine, text, { links: { kiln: THERE } });
    expect(again.sessions).toEqual({ added: 0, existing: 0, doubtful: 3 });
    expect(heldMinutes(engine)).toBe(110);
  });

  it("is in doubt also with an edit since then", async () => {
    const { engine } = await engineWith();
    await brought(engine, all(plays), { links: { kiln: HERE } });
    const edited = all([plays[0], kiln("b2", 14, 45), plays[2]]);
    const again = await brought(engine, edited, { links: { kiln: THERE } });
    expect(again.sessions).toEqual({ added: 0, existing: 2, doubtful: 1 });
    expect(heldMinutes(engine)).toBe(140);
  });

  it("goes in beside the other's once the user brings it", async () => {
    const { engine } = await engineWith();
    const text = all(nameless(plays.slice(0, 1)));
    await brought(engine, text, { links: { kiln: HERE } });
    const links = { kiln: THERE };
    const [{ there }] = (await checked(engine, text, { links })).edited;
    await brought(engine, text, { links, withEdited: there.map((each) => each.key) });
    expect(heldMinutes(engine)).toBe(120);
  });
});

describe("two games of one device that share nothing", () => {
  it("are in no doubt when one is linked for the first time", async () => {
    const { engine } = await engineWith();
    const games = [...GAMES, { key: "loom", title: "Loom", app: KILN + 1 }];
    const plays = nameless([kiln("a", 40, 61), play("b", 39, { game: "loom", minutes: 23 })]);
    const text = file(plays, { games, written: T0 });
    await brought(engine, text, { links: { kiln: HERE } });
    const later = await checked(engine, text, { links: { loom: THERE } });
    expect(later.sessions).toEqual({ added: 1, existing: 0, doubtful: 0 });
  });
});

describe("the total of a game linked to another one before", () => {
  const at = T0 - DAY;
  const held = (appId: number, minutes: number): EarlierTime => ({
    appId,
    account: ACCOUNT,
    origin: "notebook",
    activeMs: minutes * MINUTE,
    at,
  });
  const text = (written = T0) =>
    file([], { games: GAMES, written, fixes: [{ game: "kiln", minutes: 60 }] });
  const totals = async (earlier: readonly EarlierTime[], choices: ImportChoices) => {
    const { engine } = await engineWith();
    return (
      (await checkImport(
        keepingTotals(engine, earlier),
        await reading(text()),
        choices,
      )) as ImportCheck
    ).totals;
  };
  const links = { kiln: THERE };

  it("is in doubt until the user brings it", async () => {
    expect(await totals([held(HERE, 60)], { links })).toMatchObject([
      { appId: THERE, outcome: "doubtful", doubt: "other-game" },
    ]);
    expect(await totals([held(HERE, 60)], { links, withTotals: [THERE] })).toMatchObject([
      { outcome: "new" },
    ]);
  });

  it("is in doubt also where it would add to the one held", async () => {
    expect(await totals([held(HERE, 60), held(THERE, 20)], { links })).toMatchObject([
      { outcome: "doubtful", doubt: "other-game", held: 20 * MINUTE },
    ]);
  });

  it("is in no doubt for the game it was always linked to", async () => {
    expect(await totals([held(THERE, 20)], { links })).toMatchObject([{ outcome: "newer" }]);
  });

  it("is in no doubt for a game of the store, whose id is its own", () => {
    const plan = {
      origin: "notebook",
      takenAt: T0,
      sessions: [],
      days: [],
      totals: [{ appId: 1, account: ACCOUNT, activeMs: HOUR }],
      leftOut: [],
    };
    const [check] = totalChecks(plan, [held(HERE, 60)], T0);
    expect(check).toMatchObject({ outcome: "new" });
  });
});
