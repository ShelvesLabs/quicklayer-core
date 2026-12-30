import { describe, expect, it } from "vitest";
import { withoutGone, withoutMasked } from "../../src/history/gone";
import { playOf } from "../../src/history/ids";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { RawEvent } from "../../src/sessions/events";
import { buildSessions, type Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { SEEDS, stream, T0 } from "../helpers";
import { HERE, holding, played } from "./changes";

const START = T0 - 2 * DAY;
const one = played("1@5", START);
const two = played("1@6", START + 2 * HOUR);

async function historyOf(sessions: readonly Session[], more = {}) {
  const kv = memoryKeyValue(holding(sessions, more));
  return { kv, store: await HistoryStore.open(kv) };
}

describe("sessions deleted for good", () => {
  it("leave only their marks, excluded or not", async () => {
    const corrections = [{ sessionId: one.id, activeMs: MINUTE, at: 1 }];
    const { kv, store } = await historyOf([one, two], { corrections });
    await store.revise({ kind: "exclude", sessions: [two.id] }, T0);
    expect(store.canRemove([one.id, two.id], T0)).toBe(true);
    expect(await store.removeForGood([one.id, two.id], T0)).toBe(true);
    expect(kv.dump()).toMatchObject({
      sessions: [],
      daily: [],
      corrections: [],
      revisions: { list: [], retired: { [HERE]: ["@5", "@6"] } },
    });
    const again = await HistoryStore.open(kv);
    expect(again.view(T0)).toMatchObject({ sessions: [], revised: { excluded: [] } });
    expect(await store.removeForGood([one.id], T0)).toBe(false);
  });

  it("go whole: a piece cannot, and what was joined goes together", async () => {
    const { store } = await historyOf([one, two]);
    const cut = START + 30 * MINUTE;
    const split = await store.revise({ kind: "split", session: one.id, cut }, T0);
    const [first, second] = store.view(T0).sessions;
    expect(await store.removeForGood([first.id], T0)).toBe(false);
    expect(await store.removeForGood([], T0)).toBe(false);
    expect(store.canRemove([first.id, second.id], T0)).toBe(true);
    await store.revise({ kind: "undo", revision: split.ok ? split.revision : "" }, T0);
    await store.revise({ kind: "join", sessions: [one.id, two.id] }, T0);
    const [joined] = store.view(T0).sessions;
    expect(await store.removeForGood([joined.id], T0)).toBe(true);
    expect(store.view(T0).revised?.retired).toEqual(new Set([`${HERE}/@5`, `${HERE}/@6`]));
  });

  it("stay gone while the log still has them, and leave the rest of it", async () => {
    const { store } = await historyOf([]);
    await store.startRun();
    await store.append({ kind: "app.start", appId: 5 }, T0 - 2 * HOUR, 0);
    await store.append({ kind: "app.stop", appId: 5 }, T0 - HOUR, HOUR);
    await store.append({ kind: "app.start", appId: 6 }, T0 - HOUR, HOUR);
    const [{ id }] = store.view(T0).sessions;
    expect(await store.removeForGood([id], T0)).toBe(true);
    expect(store.view(T0)).toMatchObject({ sessions: [], open: [{ appId: 6 }] });
    for (const now of [T0 + 5 * HOUR, T0 + 8 * HOUR, T0 + 60 * DAY]) {
      await store.compact(now);
      const { sessions, daily } = store.view(now);
      expect([...sessions, ...daily].filter((s) => s.appId === 5)).toEqual([]);
    }
  });

  /** The games the log names. */
  const named = (kv: { dump(): Record<string, unknown> }) =>
    new Set((kv.dump().raw as { appId?: number }[]).flatMap((e) => e.appId ?? []));

  it("leave no trace in the log while another game stays open", async () => {
    const { store, kv } = await historyOf([]);
    await store.startRun();
    const start = T0 - 9 * HOUR;
    await store.append({ kind: "app.start", appId: 6 }, start, 0);
    await store.append({ kind: "app.start", appId: 5 }, start + HOUR, HOUR);
    await store.append({ kind: "app.stop", appId: 5 }, start + 2 * HOUR, 2 * HOUR);
    await store.append({ kind: "app.start", appId: 7 }, start + 2 * HOUR, 2 * HOUR);
    await store.append({ kind: "app.stop", appId: 7 }, start + 3 * HOUR, 3 * HOUR);
    const { open, sessions } = store.view(T0);
    expect(await store.removeForGood([sessions[0].id], T0)).toBe(true);
    expect(named(kv)).toEqual(new Set([6, 7]));
    expect(store.view(T0)).toMatchObject({ open: [{ start, activeMs: open[0].activeMs }] });
    expect(store.view(T0).sessions).toEqual([sessions[1]]);
  });

  it("leave no start behind when the game went on after a sleep", async () => {
    const { store, kv } = await historyOf([]);
    await store.startRun();
    const start = T0 - 9 * HOUR;
    await store.append({ kind: "app.start", appId: 5, name: "Moss Valley" }, start, 0);
    await store.append({ kind: "checkpoint" }, start + 57 * MINUTE, 57 * MINUTE);
    await store.append({ kind: "suspend" }, start + HOUR, HOUR);
    await store.append({ kind: "resume" }, start + 6 * HOUR, HOUR);
    const { open, sessions } = store.view(T0);
    expect(await store.removeForGood([sessions[0].id], T0)).toBe(true);
    await store.compact(T0);
    expect(kv.dump().raw).toMatchObject([
      { kind: "app.start", at: start + HOUR },
      { kind: "suspend" },
      { kind: "resume" },
    ]);
    const { originSeq, ...going } = open[0];
    expect(store.view(T0, { minSessionMs: 1 })).toMatchObject({
      sessions: [],
      open: [{ ...going, play: originSeq }],
    });
  });

  it("leave only their hours when the clock was set as they ran", async () => {
    const { store, kv } = await historyOf([]);
    await store.startRun();
    const start = T0 - 9 * HOUR;
    await store.append({ kind: "app.start", appId: 5 }, start, 0);
    await store.append({ kind: "checkpoint" }, start + 3 * HOUR, HOUR);
    await store.append({ kind: "app.start", appId: 6 }, start + 3 * HOUR, HOUR);
    await store.append({ kind: "app.stop", appId: 5 }, start + 4 * HOUR, 2 * HOUR);
    const { open, sessions } = store.view(T0);
    expect(await store.removeForGood([sessions[0].id], T0)).toBe(true);
    expect(named(kv).has(5)).toBe(false);
    expect(store.view(T0)).toMatchObject({ sessions: [], open: [{ start: open[0].start }] });
  });

  it.each(SEEDS.slice(0, 30))("seed %i: change no other session of the log", async (seed) => {
    const { events, now, lastRun } = stream(seed, seed % 2 === 0, 80);
    const build = (raw: readonly RawEvent[]) =>
      buildSessions(raw, now, { minSessionMs: 1 }, lastRun);
    const { sessions } = build(events);
    const gone = new Set(sessions.filter((_, i) => i % 5 === seed % 5).map((s) => s.id));
    const after = withoutMasked(build(withoutGone(events, { gone, recorded: new Set(), build })));
    const told = (s: Session) => ({ ...s, lastSeq: 0, originSeq: 0, play: playOf(s) });
    const kept = (list: readonly Session[]) => list.filter((s) => !gone.has(s.id)).map(told);
    expect(kept(after.sessions)).toEqual(expect.arrayContaining(kept(sessions)));
    expect(after.open.map(told)).toEqual(build(events).open.map(told));
  });

  it("leave no game behind when it goes on, with the clock set and another beside it", async () => {
    const { store, kv } = await historyOf([]);
    await store.startRun();
    const start = T0 - 20 * HOUR;
    await store.append({ kind: "app.start", appId: 5 }, start, 0);
    await store.append({ kind: "app.start", appId: 6 }, start + 3 * HOUR, HOUR);
    await store.append({ kind: "suspend" }, start + 4 * HOUR, 2 * HOUR);
    await store.append({ kind: "resume" }, start + 12 * HOUR, 2 * HOUR);
    const before = store.view(T0);
    const erased = before.sessions.find((s) => s.appId === 5);
    expect(await store.removeForGood([erased?.id ?? ""], T0)).toBe(true);
    const { sessions, open } = store.view(T0, { minSessionMs: 1 });
    expect(sessions.map((s) => [s.appId, s.start, s.end])).toEqual(
      before.sessions.filter((s) => s.appId === 6).map((s) => [6, s.start, s.end]),
    );
    expect(open.map((s) => [s.appId, s.start])).toEqual(before.open.map((s) => [s.appId, s.start]));
    const fives = (kv.dump().raw as RawEvent[]).filter((e) => "appId" in e && e.appId === 5);
    expect(fives.map((e) => e.at)).toEqual([start + 4 * HOUR]);
  });

  it("stay in a history that is only read", async () => {
    const { store } = await historyOf([one], { meta: { ...holding([]).meta, schema: 9 } });
    expect(await store.removeForGood([one.id], T0)).toBe(false);
  });

  it("weigh little: a thousand of them", async () => {
    const many = Array.from({ length: 1000 }, (_, n) =>
      played(`${200_000 + (n % 40)}@${1000 + 3 * n}`, T0 - 28 * DAY + n * 30 * MINUTE, {
        end: T0 - 28 * DAY + n * 30 * MINUTE + 5 * MINUTE,
        activeMs: 5 * MINUTE,
      }),
    );
    const { kv, store } = await historyOf(many);
    const empty = (await historyOf([])).store.bytes();
    const outcome = await store.revise({ kind: "exclude", sessions: many.map((s) => s.id) }, T0);
    expect(outcome.ok).toBe(true);
    const listed = JSON.stringify(kv.dump().revisions).length;
    await store.compact(T0 + 60 * DAY);
    expect(store.view(T0 + 60 * DAY)).toMatchObject({ sessions: [], daily: [] });
    const retired = store.bytes() - empty;
    expect(listed).toBeLessThan(55_000);
    expect(retired).toBeLessThan(15_000);
  });
});
