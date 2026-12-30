import { describe, expect, it } from "vitest";
import type { Engine } from "../../src/engine/engine";
import {
  checkImport,
  type HistoryImporter,
  type ImportCheck,
  type ImportChoices,
  storeImport,
} from "../../src/importers/index";
import { DAY, MINUTE } from "../../src/shared/time";
import { T0 } from "../../src/testing/time";
import { diary, engineWith, file, reading, roomy } from "./kit";

/** A file with one change to the first game's total, written at the time given. */
const totalOf = (minutes: number, written: number) =>
  file([], { fixes: [{ game: "moss", minutes }], written });

const checked = async (
  engine: Engine,
  text: string,
  importer: HistoryImporter = roomy,
  choices?: ImportChoices,
) => (await checkImport(engine, await reading(text, {}, importer), choices)) as ImportCheck;

const earlier = (engine: Engine) =>
  (engine.historyView()?.view.earlier ?? [])
    .map((total) => [total.origin, total.appId, total.activeMs])
    .sort();

describe("a file's totals through the engine", () => {
  it("are stored as earlier time, a newer file's in the place of an older's", async () => {
    const { engine } = await engineWith();
    const first = await checked(engine, totalOf(60, T0 - 2 * DAY));
    expect(first).toMatchObject({ adds: true, stayedOut: [], totals: [{ outcome: "new" }] });
    expect(await storeImport(engine, first)).toMatchObject({ totals: 1 });
    expect(earlier(engine)).toEqual([["notebook", 1, 60 * MINUTE]]);
    const newer = await checked(engine, totalOf(90, T0 - DAY));
    expect(newer.totals).toMatchObject([{ held: 60 * MINUTE, outcome: "newer" }]);
    await storeImport(engine, newer);
    expect(earlier(engine)).toEqual([["notebook", 1, 90 * MINUTE]]);
  });

  it("stay as held when an older file comes after a newer one", async () => {
    const { engine } = await engineWith();
    await storeImport(engine, await checked(engine, totalOf(90, T0 - DAY)));
    const older = await checked(engine, totalOf(60, T0 - 2 * DAY));
    expect(older.totals).toMatchObject([{ held: 90 * MINUTE, outcome: "kept" }]);
    expect(older.adds).toBe(false);
    await storeImport(engine, older);
    expect(earlier(engine)).toEqual([["notebook", 1, 90 * MINUTE]]);
  });

  it("stay out for a second source until the user brings them", async () => {
    const { engine } = await engineWith();
    await storeImport(engine, await checked(engine, totalOf(60, T0 - DAY)));
    const second = await checked(engine, totalOf(60, T0 - DAY), diary);
    expect(second.totals).toMatchObject([{ outcome: "doubtful", lineAfter: 60 * MINUTE }]);
    expect(second.plan.totals).toEqual([]);
    await storeImport(engine, second);
    expect(earlier(engine)).toEqual([["notebook", 1, 60 * MINUTE]]);
    const brought = await checked(engine, totalOf(60, T0 - DAY), diary, { withTotals: [1] });
    expect(brought.totals).toMatchObject([{ outcome: "new", lineAfter: 120 * MINUTE }]);
    await storeImport(engine, brought);
    expect(earlier(engine)).toEqual([
      ["diary", 1, 60 * MINUTE],
      ["notebook", 1, 60 * MINUTE],
    ]);
  });

  it("stay out for the same change under another account until the user brings them", async () => {
    const { engine } = await engineWith();
    const own = totalOf(60, T0 - DAY);
    const read = await reading(own);
    await storeImport(engine, await checked(engine, own));
    const sibling = { ...read, account: "b".repeat(32) };
    const check = (await checkImport(engine, sibling)) as ImportCheck;
    expect(check.totals).toMatchObject([{ outcome: "doubtful", doubt: "other-account" }]);
    expect(check.adds).toBe(false);
    expect(await storeImport(engine, check)).toMatchObject({ totals: 0 });
    expect(earlier(engine)).toEqual([["notebook", 1, 60 * MINUTE]]);
    const brought = (await checkImport(engine, sibling, { withTotals: [1] })) as ImportCheck;
    expect(await storeImport(engine, brought)).toMatchObject({ totals: 1 });
    expect(earlier(engine)).toHaveLength(2);
  });

  it("stay out for a shortcut linked to another game before until the user brings them", async () => {
    const { engine } = await engineWith();
    const games = [{ key: "kiln", title: "Night Kiln", app: 3_000_000_101 }];
    const text = file([], { games, fixes: [{ game: "kiln", minutes: 60 }], written: T0 - DAY });
    await storeImport(engine, await checked(engine, text, roomy, { links: { kiln: 11 } }));
    const again = await checked(engine, text, roomy, { links: { kiln: 12 } });
    expect(again.totals).toMatchObject([{ outcome: "doubtful", doubt: "other-game" }]);
    expect(await storeImport(engine, again)).toMatchObject({ totals: 0 });
    expect(earlier(engine)).toEqual([["notebook", 11, 60 * MINUTE]]);
  });

  it("grow when a second game of the same file is linked to the same one here", async () => {
    const { engine } = await engineWith();
    const games = [
      { key: "kiln", title: "Night Kiln", app: 3_000_000_101 },
      { key: "loom", title: "Loom", app: 3_000_000_102 },
    ];
    const fixes = [
      { game: "kiln", minutes: 60 },
      { game: "loom", minutes: 30 },
    ];
    const text = file([], { games, fixes, written: T0 - DAY });
    await storeImport(engine, await checked(engine, text, roomy, { links: { kiln: 11 } }));
    const links = { kiln: 11, loom: 11 };
    const both = await checked(engine, text, roomy, { links });
    expect(both.totals).toMatchObject([{ outcome: "newer", lineAfter: 90 * MINUTE }]);
    expect(await storeImport(engine, both)).toMatchObject({ totals: 1 });
    expect(earlier(engine)).toEqual([["notebook", 11, 90 * MINUTE]]);
    expect(await checked(engine, text, roomy, { links })).toMatchObject({ adds: false });
  });
});
