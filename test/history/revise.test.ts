import { describe, expect, it } from "vitest";
import type { SessionChange } from "../../src/history/revisions";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { SEEDS, T0 } from "../helpers";
import {
  ACCOUNT,
  changeAtRandom,
  cutAfter,
  HERE,
  holding,
  month,
  OTHER,
  played,
  THERE,
} from "./changes";

const START = T0 - 2 * DAY;
const one = played("1@5", START);
const two = played("2@6", START + 2 * HOUR);
const far = played(`${THERE}/1@5`, START + 2 * HOUR, { device: THERE });

async function historyOf(sessions: readonly Session[], more = {}, policy = {}) {
  const kv = memoryKeyValue(holding(sessions, more));
  return { kv, store: await HistoryStore.open(kv, { policy }) };
}

const stored = (kv: { dump(): Record<string, unknown> }) => kv.dump() as Record<string, never>;
const undo = (revision: string) => ({ kind: "undo", revision }) as const;
const exclude = (...sessions: string[]) => ({ kind: "exclude", sessions }) as const;

describe("a history with revisions", () => {
  it("is written as before until the first one, then with them beside the schema", async () => {
    const { kv, store } = await historyOf([one, two]);
    await store.compact(T0);
    expect(JSON.stringify(kv.dump())).toBe(JSON.stringify(holding([one, two])));
    const outcome = await store.revise(exclude(one.id), T0);
    expect(outcome).toEqual({ ok: true, revision: `${HERE}/r900`, crosses: [] });
    expect(kv.dump()).toMatchObject({
      meta: { schema: 2, nextSeq: 901 },
      sessions: [one, two],
      revisions: {
        list: [{ id: `${HERE}/r900`, at: T0, kind: "exclude", sessions: [`${HERE}/1@5`] }],
        retired: {},
      },
    });
    const again = await HistoryStore.open(kv);
    expect(again.status).toBe("ok");
    expect(again.view(T0)).toEqual(store.view(T0));
    expect(again.view(T0)).toMatchObject({ sessions: [two], revised: { excluded: [one] } });
  });

  it("reads one of a later version without writing it", async () => {
    const none = { list: [], retired: {} };
    for (const [schema, revisions] of [[3], [3, "x"], [3, { list: "x" }], [4, none]] as const) {
      const { kv, store } = await historyOf([one], {
        meta: { ...holding([]).meta, schema },
        ...(revisions && { revisions }),
      });
      expect(store.status).toBe("read-only");
      const before = JSON.stringify(kv.dump());
      expect(await store.revise(exclude(one.id), T0)).toEqual({ ok: false, reason: "read-only" });
      expect(await store.uncorrect(one.id)).toBe(false);
      expect(JSON.stringify(kv.dump())).toBe(before);
    }
  });

  it("reads the ones kept under a later schema number, and skips what does not check", async () => {
    const first = { id: `${HERE}/r9`, at: 5, kind: "exclude", sessions: [`${HERE}/1@5`] };
    const wrong = [
      { ...first, id: "r9" },
      { ...first, at: -1 },
      { ...first, kind: "melt" },
      { ...first, kind: "toString" },
      { ...first, sessions: [] },
      { ...first, sessions: ["1@5"] },
      { ...first, over: ["x"] },
      { ...first, kind: "times", session: `${HERE}/1@5`, start: 9, end: 9, activeMs: 1000 },
      { ...first, kind: "times", session: `${HERE}/1@5`, activeMs: 13 * HOUR },
      { ...first, kind: "move", appId: "7" },
      null,
    ];
    const { kv, store } = await historyOf([one, two], {
      meta: { ...holding([]).meta, schema: 3 },
      revisions: { list: [...wrong, first], retired: { [HERE]: ["2@6"], x: ["1"], [THERE]: 4 } },
    });
    expect([store.status, stored(kv).meta]).toMatchObject(["ok", { schema: 2 }]);
    expect(store.view(T0)).toMatchObject({ sessions: [] });
    expect(store.view(T0).revised).toMatchObject({ revisions: [first], excluded: [one] });
    expect(store.view(T0).revised?.retired).toEqual(new Set([`${HERE}/@6`]));
  });

  it("opens with undos that name each other, and knows none of them", async () => {
    const out = { id: `${HERE}/r9`, at: 5, kind: "exclude", sessions: [`${HERE}/1@5`] };
    const [a, b] = [`${HERE}/r10`, `${HERE}/r11`];
    const knot = [
      { id: a, at: 6, kind: "undo", revision: b },
      { id: b, at: 7, kind: "undo", revision: a },
      { id: `${HERE}/r12`, at: 8, kind: "undo", revision: `${HERE}/r12` },
    ];
    const revisions = { list: [out, ...knot], retired: {} };
    const { kv, store } = await historyOf([one, two], { revisions });
    expect(store.status).toBe("ok");
    expect(store.view(T0)).toMatchObject({ sessions: [two], revised: { excluded: [one] } });
    for (const { id } of knot)
      expect(await store.revise(undo(id), T0)).toEqual({ ok: false, reason: "unknown" });
    expect((await store.revise(undo(out.id), T0)).ok).toBe(true);
    const kept = stored(kv).revisions as { list: { id: string }[] };
    expect(kept.list.map((r) => r.id)).toEqual([out.id, `${HERE}/r900`]);
  });

  it("leaves none after a purge, and gives no number twice", async () => {
    const { kv, store } = await historyOf([one]);
    await store.revise(exclude(one.id), T0);
    await store.purge();
    expect(stored(kv).meta).toMatchObject({ schema: 2 });
    expect(kv.dump()).not.toHaveProperty("revisions");
    expect(store.view(T0)).not.toHaveProperty("revised");
    const add = { kind: "add", appId: 1, start: START, end: START + HOUR, activeMs: HOUR } as const;
    expect(await store.revise(add, T0)).toMatchObject({ revision: `${HERE}/r901` });
  });

  it("dates a change after the ones it is made over, and names them", async () => {
    const { store } = await historyOf([one]);
    const set = { kind: "times", session: one.id, activeMs: MINUTE } as const;
    await store.revise(set, T0);
    await store.revise({ ...set, activeMs: 2 * MINUTE }, T0 - HOUR);
    await store.revise(undo(`${HERE}/r901`), T0 - 2 * HOUR);
    const { revisions = [] } = store.view(T0).revised ?? {};
    expect(revisions.map((r) => [r.at, r.over])).toEqual([
      [T0, undefined],
      [T0 + 1, [`${HERE}/r900`]],
      [T0 + 2, undefined],
    ]);
    expect(store.view(T0).sessions[0].activeMs).toBe(MINUTE);
  });
});

const times = (over: object) =>
  ({ kind: "times", session: one.id, activeMs: 30 * MINUTE, ...over }) as SessionChange;
const add = (over: object) =>
  ({
    kind: "add",
    appId: 1,
    start: T0 - 3 * HOUR,
    end: T0 - 2 * HOUR,
    activeMs: HOUR,
    ...over,
  }) as SessionChange;

describe("a change refused", () => {
  const cases: readonly (readonly [string, string, SessionChange])[] = [
    ["an unknown session", "unknown", exclude("9@9")],
    ["no session", "unknown", exclude()],
    ["a session not excluded", "unknown", { kind: "include", sessions: [one.id] }],
    ["an unknown revision", "unknown", undo(`${HERE}/r1`)],
    ["a running session", "open", exclude("5@100")],
    ["an end before the start", "bad-time", times({ end: START - 1 })],
    ["more time than the hours", "bad-time", times({ start: START + 40 * MINUTE })],
    ["under a minute", "bad-time", times({ activeMs: 30_000 })],
    ["a part of a second", "bad-time", times({ activeMs: 90_001 })],
    ["more time than the session lasted", "too-long", times({ activeMs: 13 * HOUR })],
    ["a new one longer than its hours", "bad-time", add({ activeMs: 2 * HOUR })],
    ["an end after now", "future", add({ start: T0 - HOUR, end: T0 + 1 })],
    ["days no longer whole", "too-old", add({ start: T0 - 31 * DAY, end: T0 - 31 * DAY + HOUR })],
    ["no such game", "bad-game", add({ appId: 0 })],
    ["no such account", "bad-game", add({ account: "me" })],
    ["a move to nowhere", "bad-game", { kind: "move", sessions: [one.id] }],
    ["the same game then", "crosses", add({ start: START, end: START + HOUR })],
    ["a stretch over the next one", "crosses", times({ end: START + 5 * HOUR })],
    ["the running game", "crosses", add({ appId: 5, start: T0 - 80 * MINUTE, end: T0 })],
    ["a cut outside", "bad-time", { kind: "split", session: one.id, cut: START }],
    ["one session to join", "unknown", { kind: "join", sessions: [one.id, one.id] }],
    ["two games to join", "unlike", { kind: "join", sessions: [one.id, two.id] }],
    ["two devices to join", "unlike", { kind: "join", sessions: [one.id, far.id] }],
    ["one between the joined", "crosses", { kind: "join", sessions: [one.id, "1@8"] }],
  ];

  it.each(cases)("for %s", async (_what, reason, change) => {
    const between = played("1@7", START + 4 * HOUR);
    const last = played("1@8", START + 6 * HOUR);
    const { kv, store } = await historyOf([one, two, far, between, last]);
    await store.startRun();
    await store.append({ kind: "app.start", appId: 5 }, T0 - HOUR, 0);
    const running = store.view(T0).open[0].id;
    const named = JSON.parse(JSON.stringify(change).replace("5@100", running));
    const before = JSON.stringify(kv.dump());
    expect(store.previewRevision(named, T0)).toEqual({ ok: false, reason });
    expect(await store.revise(named, T0)).toEqual({ ok: false, reason });
    expect(JSON.stringify(kv.dump())).toBe(before);
  });

  it("for a day already folded", async () => {
    const day = { appId: 1, day: 20_000, device: HERE, account: ACCOUNT, sessions: 2 };
    const hours = { start: START - 9 * HOUR, end: START - 4 * HOUR, activeMs: HOUR, longestMs: 1 };
    const { store } = await historyOf([one], { daily: [{ ...day, ...hours, continued: 0 }] });
    const change = add({ start: START - 5 * HOUR, end: START - 3 * HOUR });
    expect(await store.revise(change, T0)).toEqual({ ok: false, reason: "folded" });
    expect((await store.revise({ ...change, appId: 2 } as SessionChange, T0)).ok).toBe(true);
  });

  it("for a session that starting the game again would go on with", async () => {
    const { store } = await historyOf([]);
    await store.startRun();
    await store.append({ kind: "app.start", appId: 5 }, T0 - HOUR, 0);
    await store.append({ kind: "app.stop", appId: 5 }, T0, HOUR);
    const [{ id }] = store.view(T0).sessions;
    expect(await store.revise(exclude(id), T0 + MINUTE)).toEqual({ ok: false, reason: "open" });
    expect((await store.revise(exclude(id), T0 + 3 * MINUTE)).ok).toBe(true);
  });
});

describe("a change taken", () => {
  it("tells the other games and devices it now crosses, and only those", async () => {
    const beside = played("3@7", START + 30 * MINUTE);
    const { store } = await historyOf([one, two, far, beside]);
    const longer = times({ end: START + 90 * MINUTE });
    expect(await store.revise(longer, T0)).toMatchObject({ ok: true, crosses: [] });
    const onto = add({ start: START + 100 * MINUTE, end: START + 3 * HOUR });
    expect(store.previewRevision(onto, T0)).toEqual({ ok: true, crosses: [two.id, far.id] });
  });

  it("takes a new session as long as its hours, however long", async () => {
    const { store } = await historyOf([one]);
    const long = add({ start: T0 - 26 * DAY, end: T0 - 26 * DAY + 20 * HOUR, activeMs: 20 * HOUR });
    expect(await store.revise(long, T0)).toMatchObject({ ok: true });
  });

  it("gives a game its pieces, each a session of its own", async () => {
    const { store } = await historyOf([one]);
    await store.revise({ kind: "split", session: one.id, cut: START + 30 * MINUTE }, T0);
    const [, second] = store.view(T0).sessions;
    expect((await store.revise({ kind: "move", sessions: [second.id], appId: 8 }, T0)).ok).toBe(
      true,
    );
    const { sessions } = store.view(T0);
    expect(sessions.map((s) => [s.appId, s.activeMs])).toEqual([
      [1, 25 * MINUTE],
      [8, 25 * MINUTE],
    ]);
    expect(sessions[1].revised).toHaveLength(2);
  });

  it("is taken back unless something else took its place", async () => {
    const { store } = await historyOf([one]);
    await store.revise(exclude(one.id), T0);
    await store.revise(add({ start: START, end: START + HOUR }), T0);
    expect(await store.revise(undo(`${HERE}/r900`), T0)).toEqual({ ok: false, reason: "crosses" });
    expect((await store.revise(undo(`${HERE}/r901`), T0)).ok).toBe(true);
    expect((await store.revise(undo(`${HERE}/r900`), T0)).ok).toBe(true);
    expect(await store.revise(undo(`${HERE}/r900`), T0)).toEqual({ ok: false, reason: "unknown" });
    expect(store.view(T0).sessions).toEqual([one]);
  });

  it("is taken back with the clock set before the session, though none is made then", async () => {
    const { store } = await historyOf([one]);
    const made = await store.revise(times({ end: START + 90 * MINUTE }), T0);
    expect(made).toMatchObject({ ok: true, revision: `${HERE}/r900` });
    const early = START - DAY;
    const added = add({ start: T0 - HOUR, end: T0 });
    expect(await store.revise(added, early)).toEqual({ ok: false, reason: "future" });
    expect((await store.revise(undo(`${HERE}/r900`), early)).ok).toBe(true);
    expect(store.view(T0).sessions).toEqual([one]);
  });

  it("leaves a time alone where corrections are, and takes it back", async () => {
    const { kv, store } = await historyOf([one, two]);
    expect(await store.correct(one.id, 5 * MINUTE, T0)).toBe(true);
    expect(stored(kv).meta).toMatchObject({ schema: 2 });
    expect(await store.uncorrect(one.id)).toBe(true);
    expect(await store.uncorrect(one.id)).toBe(false);
    expect(store.view(T0).sessions).toEqual([one, two]);
    await store.revise({ kind: "move", sessions: [two.id], account: OTHER }, T0);
    expect(await store.correct(two.id, 7 * MINUTE, T0)).toBe(true);
    expect(stored(kv).corrections).toEqual([]);
    expect(store.view(T0).sessions[1]).toMatchObject({ account: OTHER, activeMs: 7 * MINUTE });
  });

  const CUTS = [0, 1].flatMap((made) =>
    [0, 1, 2, 3, 4, 5].map((writes) => [made, writes] as const),
  );

  it.each(CUTS)(
    "is whole or not there: %i before it, cut after %i writes",
    async (made, writes) => {
      const { kv, store: whole } = await historyOf([one, two]);
      for (const change of [exclude(two.id)].slice(0, made)) await whole.revise(change, T0);
      const store = await HistoryStore.open(cutAfter(kv, writes));
      const change = { kind: "split", session: one.id, cut: START + 30 * MINUTE } as const;
      const taken = await store.revise(change, T0).then(
        () => 1,
        () => 0,
      );
      const again = await HistoryStore.open(kv);
      const read = [whole, store, again].map((each) => JSON.stringify(each.view(T0).sessions));
      await whole.revise(change, T0);
      const either = [read[0], JSON.stringify(whole.view(T0).sessions)];
      expect(read[1]).toBe(either[taken]);
      expect(either.slice(taken)).toContain(read[2]);
    },
  );

  it.each([1, 2])("is not there when write %i alone fails", async (failing) => {
    const { kv } = await historyOf([one]);
    let writes = 0;
    const set = async (key: string, value: unknown) => {
      writes += 1;
      if (writes === failing) throw new Error("busy");
      await kv.set(key, value);
    };
    const store = await HistoryStore.open({ ...kv, set });
    await expect(store.revise(exclude(one.id), T0)).rejects.toThrow();
    await store.flush();
    expect(store.view(T0).sessions).toEqual([one]);
    expect((await HistoryStore.open(kv)).view(T0).sessions).toEqual([one]);
    expect((await store.revise(exclude(one.id), T0)).ok).toBe(true);
    expect((await HistoryStore.open(kv)).view(T0).sessions).toEqual([]);
  });

  it("is kept with another asked for at once", async () => {
    const { kv, store } = await historyOf([one, two]);
    await Promise.all([store.revise(exclude(one.id), T0), store.revise(exclude(two.id), T0)]);
    expect((await HistoryStore.open(kv)).view(T0).revised?.revisions).toHaveLength(2);
  });

  it("is kept by a signal recorded meanwhile", async () => {
    const { kv, store } = await historyOf([one]);
    await store.startRun();
    const revised = store.revise(exclude(one.id), T0);
    const appended = store.append({ kind: "app.start", appId: 5 }, T0, 0);
    await Promise.all([revised, appended]);
    const again = await HistoryStore.open(kv);
    expect(again.status).toBe("ok");
    expect(again.view(T0).sessions).toEqual([]);
    expect([again.rawCount, stored(kv).meta]).toMatchObject([1, { schema: 2 }]);
  });
});

const byGame = ({ sessions, daily }: ReturnType<HistoryStore["view"]>) => {
  const totals = new Map<string, readonly [number, number]>();
  for (const { appId, account, activeMs, ...rest } of [...sessions, ...daily]) {
    const key = `${appId}/${account}`;
    const [count, ms] = totals.get(key) ?? [0, 0];
    totals.set(key, [count + ("sessions" in rest ? rest.sessions : 1), ms + activeMs]);
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b));
};

describe("folding what was revised", () => {
  it.each(SEEDS.slice(0, 20))("seed %i: the totals are the same whole or folded", async (seed) => {
    const { kv, store } = await historyOf(month(seed));
    expect(await changeAtRandom(store, seed, 40)).toBeGreaterThan(10);
    const start = byGame(store.view(T0));
    for (const days of [3, 9, 17, 29, 60]) {
      const now = T0 + days * DAY;
      const before = store.view(now);
      expect(byGame(before)).toEqual(start);
      await store.compact(now);
      const { revised: _before, ...read } = before;
      expect(store.view(now)).toMatchObject(read);
      const again = await HistoryStore.open(kv);
      expect(again.view(now)).toEqual(store.view(now));
    }
    expect(stored(kv)).toMatchObject({ sessions: [], revisions: { list: [] } });
  });

  it("keeps a day apart from what was taken out of it, for as long as the ids tell", async () => {
    const { store } = await historyOf([one, two]);
    await store.revise(exclude(one.id), T0);
    await store.revise({ kind: "move", sessions: [two.id], appId: 8 }, T0);
    const later = T0 + 40 * DAY;
    await store.compact(later);
    const { sessions, daily, revised } = store.view(later);
    expect(sessions).toEqual([]);
    expect(daily).toMatchObject([{ appId: 8, sessions: 1, activeMs: two.activeMs }]);
    expect(revised).toMatchObject({ revisions: [], excluded: [] });
    expect(revised?.retired).toEqual(new Set([`${HERE}/@5`, `${HERE}/@6`]));
    expect(await store.revise(undo(`${HERE}/r900`), later)).toMatchObject({ reason: "unknown" });
    expect(await store.revise(exclude(one.id), later)).toMatchObject({ reason: "folded" });
  });

  it("folds what only a revision ends, though what was observed ended later", async () => {
    const lone = await historyOf([]);
    await lone.store.revise(add({ appId: 8 }), T0);
    const added = T0 + 30 * DAY;
    expect(lone.store.view(added)).toMatchObject({ sessions: [], daily: [{ appId: 8 }] });
    const { store } = await historyOf([one]);
    const cut = START + 20 * MINUTE;
    await store.revise({ kind: "split", session: one.id, cut }, T0);
    await store.revise(exclude(store.view(T0).sessions[1].id), T0);
    const past = cut + 30 * DAY + MINUTE;
    expect(store.view(cut + 30 * DAY).sessions).toHaveLength(1);
    expect(store.view(past)).toMatchObject({ sessions: [], daily: [{ appId: 1, sessions: 1 }] });
  });

  it("folds joined sessions together, and an added one taken back into nothing", async () => {
    const next = played("1@7", START + DAY);
    const { store } = await historyOf([one, next]);
    await store.revise({ kind: "join", sessions: [one.id, next.id] }, T0);
    const { ok, ...added } = await store.revise(add({ appId: 8 }), T0);
    await store.revise(undo("revision" in added ? added.revision : ""), T0);
    const between = one.end + 30 * DAY + HOUR;
    await store.compact(between);
    expect(store.view(between).sessions).toHaveLength(1);
    const after = T0 + 31 * DAY;
    await store.compact(after);
    expect(ok).toBe(true);
    expect(store.view(after).sessions).toEqual([]);
    expect(store.view(after).daily).toMatchObject([{ sessions: 1, activeMs: 100 * MINUTE }]);
    expect(store.view(after).revised).toMatchObject({ revisions: [] });
  });

  it("counts toward the quota, which folds before it deletes", async () => {
    const sessions = month(3);
    const { store: roomy } = await historyOf(sessions);
    const bytes = roomy.bytes();
    const { store } = await historyOf(sessions, {}, { quotaBytes: bytes + 100 });
    await store.revise(exclude(...sessions.slice(-10).map((s) => s.id)), T0);
    expect(store.bytes()).toBeGreaterThan(bytes + 100);
    const report = await store.compact(T0);
    expect(report).toMatchObject({ quotaDeleted: 0 });
    expect(report.bytes).toBeLessThanOrEqual(bytes + 100);
    expect(store.view(T0).daily.length).toBeGreaterThan(0);
  });
});
