import { describe, expect, it } from "vitest";
import type { Engine } from "../../src/engine/engine";
import {
  checkImport,
  type DatedPlan,
  type ImportCheck,
  type ImportChoices,
  totalChecks,
} from "../../src/importers/index";
import { changesLine } from "../../src/importers/totals";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import type { EarlierTime } from "../../src/history/earlier";
import { T0 } from "../../src/testing/time";
import { ACCOUNT, engineWith, file, keepingTotals, play, reading } from "./kit";

const fix = (game: string, minutes: number) => ({ game, minutes });

/** A check against a history that keeps earlier time. */
const checked = async (engine: Engine, text: string, choices?: ImportChoices) =>
  (await checkImport(keepingTotals(engine), await reading(text), choices)) as ImportCheck;

describe("a file's totals with no date", () => {
  it("are one for each game: its changes summed, also below zero", async () => {
    const fixes = [fix("moss", 90), fix("road", -30), fix("moss", -20), fix("road", -15)];
    const read = await reading(file([], { fixes }));
    expect(read.totals).toEqual([
      { game: "moss", activeMs: 70 * MINUTE },
      { game: "road", activeMs: -45 * MINUTE },
    ]);
  });

  it("become no session and change none", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, file([play("a", 30)], { fixes: [fix("moss", -10)] }));
    expect(check.plan.sessions).toHaveLength(1);
    expect(check.plan.sessions[0].activeMs).toBe(50 * MINUTE);
    expect(check.plan.totals).toEqual([
      { appId: 1, name: "Moss Valley", account: ACCOUNT, activeMs: -10 * MINUTE },
    ]);
    expect(check.whole.sessions.added).toBe(1);
  });

  it("stay a total when the changes of a game cancel out", async () => {
    const read = await reading(file([], { fixes: [fix("moss", 10), fix("moss", -10)] }));
    expect(read.totals).toEqual([{ game: "moss", activeMs: 0 }]);
  });

  it("stay out with a game that is to link, told with it", async () => {
    const { engine } = await engineWith();
    const games = [{ key: "kiln", title: "Night Kiln" }];
    const check = await checked(engine, file([], { games, fixes: [fix("kiln", 45)] }));
    expect(check.plan.totals).toEqual([]);
    expect(check.totals).toEqual([]);
    expect(check.toLink).toEqual([
      {
        key: "kiln",
        name: "Night Kiln",
        suggestions: [],
        sessions: 0,
        activeMs: 0,
        totalMs: 45 * MINUTE,
      },
    ]);
    expect(check).toMatchObject({ adds: false, whyNot: "all-out" });
  });

  it("are left out for the games the user chose", async () => {
    const { engine } = await engineWith();
    const text = file([], { fixes: [fix("moss", 60), fix("road", 30)] });
    const check = await checked(engine, text, { withoutTotals: [1] });
    expect(check.plan.totals.map((t) => t.appId)).toEqual([2]);
    expect(check.totals.map((t) => t.appId)).toEqual([2]);
  });

  it("are enough for an import to add something", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, file([], { fixes: [fix("moss", 60)] }));
    expect(check).toMatchObject({ adds: true, whyNot: null });
    expect(check.totals).toEqual([
      {
        appId: 1,
        name: "Moss Valley",
        activeMs: 60 * MINUTE,
        held: null,
        outcome: "new",
        lineBefore: 0,
        lineAfter: 60 * MINUTE,
      },
    ]);
  });

  it("add nothing when all of them come to nothing", async () => {
    const { engine } = await engineWith();
    const check = await checked(engine, file([], { fixes: [fix("moss", 10), fix("moss", -10)] }));
    expect(check).toMatchObject({ adds: false, whyNot: "all-here" });
  });
});

describe("a total against the earlier time the history holds", () => {
  const plan = (activeMs: number, takenAt?: number): DatedPlan => ({
    origin: "notebook",
    ...(takenAt !== undefined && { takenAt }),
    sessions: [],
    days: [],
    totals: [{ appId: 1, account: ACCOUNT, activeMs }],
    leftOut: [],
  });
  const held = (activeMs: number, at: number, more: Partial<EarlierTime> = {}): EarlierTime => ({
    appId: 1,
    account: ACCOUNT,
    origin: "notebook",
    activeMs,
    at,
    ...more,
  });
  const only = (p: DatedPlan, earlier: readonly EarlierTime[], brought: number[] = []) =>
    totalChecks(p, earlier, T0, brought)[0];

  it("is new where its source gave none for the game", () => {
    const others = [held(50, T0 - DAY, { appId: 2 })];
    expect(only(plan(90, T0), others)).toMatchObject({ held: null, outcome: "new", lineAfter: 90 });
  });

  it.each(["b".repeat(32), undefined])(
    "is in doubt where its source gave one under another account: %s",
    (account) => {
      const other = [held(90, T0 - DAY, { account })];
      const check = only(plan(90, T0), other);
      expect(check).toMatchObject({ held: null, outcome: "doubtful", doubt: "other-account" });
      expect(check.lineAfter).toBe(check.lineBefore);
      expect(only(plan(90, T0), other, [1])).toMatchObject({ outcome: "new", lineAfter: 90 });
    },
  );

  it("takes the place of its own although another account has one too", () => {
    const both = [held(60, T0 - DAY), held(60, T0 - DAY, { account: "b".repeat(32) })];
    expect(only(plan(90, T0), both)).toMatchObject({ held: 60, outcome: "newer", lineAfter: 90 });
  });

  it("is not checked past what the history takes, and is told as not understood", async () => {
    const { engine } = await engineWith();
    const huge = fix("moss", 60 * 1_000_001);
    const check = await checked(engine, file([], { fixes: [huge, fix("road", 30)] }));
    expect(check.totals.map((total) => total.appId)).toEqual([2]);
    expect(check.stayedOut).toEqual([{ reason: "malformed", count: 1 }]);
  });

  it("takes the place of the one an older file gave, and does not add to it", () => {
    expect(only(plan(90, T0 - DAY), [held(60, T0 - 2 * DAY)])).toMatchObject({
      held: 60,
      outcome: "newer",
      lineBefore: 60,
      lineAfter: 90,
    });
  });

  it("stays out when the history holds one from a newer file", () => {
    expect(only(plan(90, T0 - DAY), [held(60, T0)])).toMatchObject({
      held: 60,
      outcome: "kept",
      lineBefore: 60,
      lineAfter: 60,
    });
  });

  it("changes with the links of the games of one file", () => {
    const at = T0 - DAY;
    expect(only(plan(90, at), [held(60, at)])).toMatchObject({ outcome: "newer", lineAfter: 90 });
    expect(only(plan(60, at), [held(60, at)])).toMatchObject({ outcome: "kept" });
  });

  it("counts as made now when the file does not say when it was made", () => {
    expect(only(plan(90), [held(60, T0 - DAY)])).toMatchObject({ outcome: "newer", lineAfter: 90 });
    expect(only(plan(60), [held(60, T0 - DAY)])).toMatchObject({ outcome: "kept" });
  });

  it("never counts as made after now", () => {
    expect(only(plan(90, T0 + DAY), [held(60, T0 + HOUR)])).toMatchObject({ outcome: "kept" });
  });

  it("goes by the newest its source gave", () => {
    const earlier = [held(60, T0 - 3 * DAY), held(70, T0 - 2 * DAY)];
    expect(only(plan(90, T0 - DAY), earlier)).toMatchObject({ held: 70, lineBefore: 70 });
  });

  it("leaves another source's total on the game's line", () => {
    const earlier = [held(60, T0 - 2 * DAY), held(30, T0, { origin: "elsewhere" })];
    expect(only(plan(90, T0 - DAY), earlier)).toMatchObject({ lineBefore: 90, lineAfter: 120 });
  });

  it("takes from the line when it is negative, never below zero", () => {
    const other = [held(30, T0, { origin: "elsewhere" })];
    expect(only(plan(-20, T0), other, [1])).toMatchObject({ lineBefore: 30, lineAfter: 10 });
    expect(only(plan(-50, T0), other, [1])).toMatchObject({ lineBefore: 30, lineAfter: 0 });
    expect(only(plan(-50, T0), [])).toMatchObject({ lineBefore: 0, lineAfter: 0 });
  });

  it("is in doubt where another source gave one for the game, and stays out", () => {
    const other = [held(90, T0 - DAY, { origin: "elsewhere" })];
    const check = only(plan(90, T0), other);
    expect(check).toMatchObject({ held: null, outcome: "doubtful", doubt: "other-source" });
    expect(check).toMatchObject({ lineBefore: 90, lineAfter: 90 });
    expect(changesLine(check)).toBe(false);
  });

  it("goes in beside the other source's once the user brings it", () => {
    const other = [held(90, T0 - DAY, { origin: "elsewhere" })];
    const check = only(plan(60, T0), other, [1]);
    expect(check).toMatchObject({ outcome: "new", lineBefore: 90, lineAfter: 150 });
    expect(only(plan(60, T0), other, [2]).outcome).toBe("doubtful");
  });

  it("is in no doubt for another source's total of another game or account", () => {
    const others = [
      held(90, T0, { origin: "elsewhere", appId: 2 }),
      held(90, T0, { origin: "elsewhere", account: "b".repeat(32) }),
    ];
    expect(only(plan(60, T0), others).outcome).toBe("new");
  });
});
