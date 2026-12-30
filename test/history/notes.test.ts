import { describe, expect, it } from "vitest";
import {
  GAME_STATES,
  isNoteRecord,
  MAX_NOTE_LENGTH,
  newerNotes,
  newestNotes,
  type NoteRecord,
} from "../../src/history/notes";
import type { KeyValue } from "../../src/history/storage";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { T0 } from "../helpers";
import { asEarlierBuild } from "./builds";
import { ACCOUNT, cutAfter, HERE, holding, OTHER, played, THERE } from "./changes";

const one = played("1@5", T0 - DAY);
const two = played("2@6", T0 - 2 * DAY);
const old = played("3@7", T0 - 20 * DAY);
const away = { ...played(`${THERE}/4@8`, T0 - 3 * DAY), device: THERE };

async function historyOf(sessions: readonly Session[] = [one, two], more = {}, policy = {}) {
  const kv = memoryKeyValue(holding(sessions, more));
  return { kv, store: await HistoryStore.open(kv, { policy }) };
}

/** A store that refuses every write while it is down. */
function sometimes(inner: KeyValue, storage: { down: boolean }): KeyValue {
  const refused = () => {
    if (storage.down) throw new Error("storage gone");
  };
  return {
    get: (key) => inner.get(key),
    set: async (key, value) => {
      refused();
      await inner.set(key, value);
    },
    remove: async (key) => {
      refused();
      await inner.remove(key);
    },
  };
}

const id = (number: number, device = HERE) => `${device}/r${number}`;
const state = (over: Partial<NoteRecord> = {}) =>
  ({ kind: "state", appId: 1, state: "playing", id: id(1), at: T0, ...over }) as NoteRecord;
const notesOf = (store: HistoryStore, now = T0) => store.view(now).notes;
const texts = (store: HistoryStore, now = T0) =>
  notesOf(store, now)?.sessions.map((n) => [n.session, n.text]);

describe("the state of a game", () => {
  it("is kept under a key of its own, written with the first one", async () => {
    const { kv, store } = await historyOf();
    await store.compact(T0);
    expect(kv.dump()).not.toHaveProperty("notes");
    expect(store.view(T0)).not.toHaveProperty("notes");
    const bytes = store.bytes();
    expect(await store.setGameState(1, "playing", ACCOUNT, T0)).toBe(true);
    const kept = {
      kind: "state",
      appId: 1,
      account: ACCOUNT,
      state: "playing",
      id: id(900),
      at: T0,
    };
    expect(kv.dump()).toMatchObject({ meta: { schema: 2, nextSeq: 901 }, notes: [kept] });
    expect(store.bytes()).toBe(bytes + JSON.stringify([kept]).length + 1);
    const again = await HistoryStore.open(kv);
    expect(notesOf(again)).toEqual({
      states: [{ appId: 1, account: ACCOUNT, state: "playing", at: T0 }],
      games: [],
      sessions: [],
      records: [kept],
    });
    expect(again.view(T0).sessions).toEqual(store.view(T0).sessions);
  });

  it("is one for each game and account, the last one given", async () => {
    const { store } = await historyOf();
    await store.setGameState(1, "playing", ACCOUNT, T0);
    await store.setGameState(1, "wanted", OTHER, T0);
    await store.setGameState(1, "paused", undefined, T0);
    await store.setGameState(2, "wanted", ACCOUNT, T0);
    // A clock set back still leaves the new one after the one it takes the place of.
    expect(await store.setGameState(1, "finished", ACCOUNT, T0 - HOUR)).toBe(true);
    expect(notesOf(store)?.states).toEqual([
      { appId: 1, account: OTHER, state: "wanted", at: T0 },
      { appId: 1, state: "paused", at: T0 },
      { appId: 2, account: ACCOUNT, state: "wanted", at: T0 },
      { appId: 1, account: ACCOUNT, state: "finished", at: T0 + 1 },
    ]);
    expect(notesOf(store)?.records.map((r) => r.id)).toEqual(
      [901, 902, 903, 904].map((n) => id(n)),
    );
  });

  it("writes nothing when it is given again, or cleared with none there", async () => {
    const { kv, store } = await historyOf();
    expect(await store.setGameState(1, null, ACCOUNT, T0)).toBe(true);
    expect(kv.dump()).not.toHaveProperty("notes");
    await store.setGameState(1, "playing", ACCOUNT, T0);
    const before = JSON.stringify(kv.dump());
    expect(await store.setGameState(1, "playing", ACCOUNT, T0 + HOUR)).toBe(true);
    expect(JSON.stringify(kv.dump())).toBe(before);
  });

  it("leaves an empty record when cleared, which a view does not show", async () => {
    const { kv, store } = await historyOf();
    await store.setGameState(1, "playing", undefined, T0);
    expect(await store.setGameState(1, null, undefined, T0 + HOUR)).toBe(true);
    const cleared = { kind: "state", appId: 1, state: null, id: id(901), at: T0 + HOUR };
    expect(kv.dump().notes).toEqual([cleared]);
    expect(notesOf(await HistoryStore.open(kv))).toEqual({
      states: [],
      games: [],
      sessions: [],
      records: [cleared],
    });
    expect(await store.setGameState(1, null, undefined, T0 + DAY)).toBe(true);
    expect(kv.dump().notes).toEqual([cleared]);
  });

  it.each([
    ["no game", 0, "playing", undefined],
    ["no state", 1, "done", undefined],
    ["no account", 1, "playing", "me"],
  ])("is refused for %s", async (_what, appId, to, account) => {
    const { kv, store } = await historyOf();
    expect(await store.setGameState(appId, to as "playing", account, T0)).toBe(false);
    expect(kv.dump()).not.toHaveProperty("notes");
  });

  it("is each of the four, in the order they are offered", async () => {
    const { store } = await historyOf();
    for (const [at, to] of GAME_STATES.entries()) await store.setGameState(at + 1, to, ACCOUNT, T0);
    expect(GAME_STATES).toEqual(["playing", "finished", "paused", "wanted"]);
    expect(notesOf(store)?.states.map((s) => s.state)).toEqual(GAME_STATES);
  });
});

describe("a note", () => {
  it("is written on a game and on a session, without the space around it", async () => {
    const { kv, store } = await historyOf([one, two, away]);
    expect(await store.setNote({ appId: 1, account: ACCOUNT }, "  Left at the mill.\n", T0)).toBe(
      true,
    );
    expect(await store.setNote({ appId: 1 }, "No account", T0)).toBe(true);
    expect(await store.setNote({ session: one.id }, " Got the lantern ", T0)).toBe(true);
    expect(await store.setNote({ session: away.id }, "On the other one", T0)).toBe(true);
    expect(kv.dump().notes).toEqual([
      {
        kind: "game-note",
        appId: 1,
        account: ACCOUNT,
        text: "Left at the mill.",
        id: id(900),
        at: T0,
      },
      { kind: "game-note", appId: 1, text: "No account", id: id(901), at: T0 },
      {
        kind: "session-note",
        session: `${HERE}/1@5`,
        text: "Got the lantern",
        id: id(902),
        at: T0,
      },
      { kind: "session-note", session: away.id, text: "On the other one", id: id(903), at: T0 },
    ]);
    const again = await HistoryStore.open(kv);
    expect(notesOf(again)).toMatchObject({
      states: [],
      games: [
        { appId: 1, account: ACCOUNT, text: "Left at the mill.", at: T0 },
        { appId: 1, text: "No account", at: T0 },
      ],
      sessions: [
        { session: "1@5", text: "Got the lantern", at: T0 },
        { session: away.id, text: "On the other one", at: T0 },
      ],
    });
  });

  it("is one for each subject, under either name of a session", async () => {
    const { store } = await historyOf();
    await store.setNote({ session: one.id }, "first", T0);
    expect(await store.setNote({ session: `${HERE}/${one.id}` }, "second", T0)).toBe(true);
    expect(await store.setNote({ session: one.id }, "second", T0 + HOUR)).toBe(true);
    expect(notesOf(store)?.sessions).toEqual([{ session: one.id, text: "second", at: T0 + 1 }]);
    expect(notesOf(store)?.records).toHaveLength(1);
  });

  it("goes with an empty text, and stays gone", async () => {
    const { kv, store } = await historyOf();
    await store.setNote({ appId: 2 }, "soon", T0);
    await store.setNote({ session: two.id }, "soon", T0);
    expect(await store.setNote({ appId: 2 }, "   ", T0)).toBe(true);
    expect(await store.setNote({ session: two.id }, "", T0)).toBe(true);
    expect(notesOf(store)).toMatchObject({ games: [], sessions: [] });
    expect(kv.dump().notes).toMatchObject([{ text: "" }, { text: "" }]);
    expect(await store.setNote({ appId: 9 }, "", T0)).toBe(true);
    expect(kv.dump().notes).toHaveLength(2);
  });

  it("holds as many characters as its limit, and not one more", async () => {
    const { store } = await historyOf();
    const full = "x".repeat(MAX_NOTE_LENGTH);
    expect(MAX_NOTE_LENGTH).toBe(500);
    expect(await store.setNote({ appId: 1 }, ` ${full} `, T0)).toBe(true);
    expect(await store.setNote({ appId: 1 }, `${full}y`, T0)).toBe(false);
    expect(await store.setNote({ session: one.id }, `${full}y`, T0)).toBe(false);
    expect(notesOf(store)?.games).toEqual([{ appId: 1, text: full, at: T0 }]);
  });

  it("is refused for a game, an account or a session the history does not have", async () => {
    const { kv, store } = await historyOf([one]);
    await store.startRun();
    await store.append({ kind: "app.start", appId: 6 }, T0 - HOUR, 0);
    const [running] = store.view(T0).open;
    const before = JSON.stringify(kv.dump().notes);
    expect(await store.setNote({ appId: -1 }, "no", T0)).toBe(false);
    expect(await store.setNote({ appId: 1, account: "me" }, "no", T0)).toBe(false);
    expect(await store.setNote({ session: "9@9" }, "no", T0)).toBe(false);
    expect(await store.setNote({ session: `${THERE}/1@5` }, "no", T0)).toBe(false);
    expect(await store.setNote({ session: running.id }, "no", T0)).toBe(false);
    expect(JSON.stringify(kv.dump().notes)).toBe(before);
  });

  it("is refused, as a state is, by a history that is only read", async () => {
    const meta = { ...holding([]).meta, schema: 9 };
    const notes = [state({ id: id(3) })];
    const { kv, store } = await historyOf([one], { meta, notes });
    const before = JSON.stringify(kv.dump());
    expect(store.status).toBe("read-only");
    expect(notesOf(store)?.states).toEqual([{ appId: 1, state: "playing", at: T0 }]);
    expect(await store.setGameState(1, "finished", undefined, T0 + HOUR)).toBe(false);
    expect(await store.setNote({ appId: 1 }, "no", T0 + HOUR)).toBe(false);
    expect(await store.setNote({ session: one.id }, "no", T0 + HOUR)).toBe(false);
    expect(JSON.stringify(kv.dump())).toBe(before);
  });
});

describe("the note of a session", () => {
  it("stays with a session taken out, and comes back with it", async () => {
    const { store } = await historyOf();
    await store.setNote({ session: one.id }, "kept", T0);
    const out = await store.revise({ kind: "exclude", sessions: [one.id] }, T0);
    await store.compact(T0);
    expect(store.view(T0).sessions.map((s) => s.id)).toEqual([two.id]);
    expect(texts(store)).toEqual([[one.id, "kept"]]);
    expect(await store.setNote({ session: one.id }, "still kept", T0)).toBe(true);
    await store.revise({ kind: "undo", revision: out.ok ? out.revision : "" }, T0);
    expect(texts(store)).toEqual([[one.id, "still kept"]]);
  });

  it("goes with a session deleted for good, and nothing else does", async () => {
    const { kv, store } = await historyOf();
    await store.setGameState(1, "finished", ACCOUNT, T0);
    await store.setNote({ appId: 1, account: ACCOUNT }, "of the game", T0);
    await store.setNote({ session: one.id }, "gone", T0);
    await store.setNote({ session: two.id }, "stays", T0);
    expect(await store.removeForGood([one.id], T0)).toBe(true);
    expect(texts(store)).toEqual([[two.id, "stays"]]);
    expect((kv.dump().notes as NoteRecord[]).map((r) => r.kind)).toEqual([
      "state",
      "game-note",
      "session-note",
    ]);
    expect(await store.setNote({ session: one.id }, "back", T0)).toBe(false);
  });

  it("goes with the halves of a session deleted for good, and no file brings it back", async () => {
    const { kv, store } = await historyOf();
    await store.setNote({ session: one.id }, "whole", T0);
    await store.revise({ kind: "split", session: one.id, cut: one.start + 30 * MINUTE }, T0);
    const { sessions } = store.view(T0);
    const halves = sessions.filter((s) => s.appId === 1).map((s) => s.id);
    await store.setNote({ session: halves[0] }, "a half", T0);
    const notes = notesOf(store)?.records ?? [];
    expect(notes.map((r) => r.kind)).toEqual(["session-note", "session-note"]);
    expect(await store.removeForGood(halves, T0)).toBe(true);
    expect(kv.dump().notes).toEqual([]);
    const file = { sessions: [], daily: [], malformed: 0, notes };
    expect(await store.merge(file, T0)).toEqual({ sessions: 0, daily: 0, malformed: 0 });
    expect(JSON.stringify(kv.dump())).not.toMatch(/whole|a half/);
  });

  it("shows on both parts of its session, and on the one it is again after an undo", async () => {
    const { kv, store } = await historyOf();
    await store.setNote({ session: one.id }, "whole", T0);
    const cut = { kind: "split", session: one.id, cut: one.start + 30 * MINUTE } as const;
    const split = await store.revise(cut, T0);
    await store.compact(T0);
    const [first, second] = store.view(T0).sessions.filter((s) => s.appId === 1);
    expect(texts(store)).toEqual([
      [first.id, "whole"],
      [second.id, "whole"],
    ]);
    expect(kv.dump().notes).toHaveLength(1);
    expect(await store.setNote({ session: first.id }, "a half", T0)).toBe(true);
    expect(texts(store)).toEqual([
      [first.id, "a half"],
      [second.id, "whole"],
    ]);
    await store.revise({ kind: "undo", revision: split.ok ? split.revision : "" }, T0);
    await store.compact(T0);
    expect(texts(store)).toEqual([[one.id, "whole"]]);
    expect(kv.dump().notes).toHaveLength(2);
  });

  it("can be taken off one part and stays on the other", async () => {
    const { kv, store } = await historyOf();
    await store.setNote({ session: one.id }, "whole", T0);
    await store.revise({ kind: "split", session: one.id, cut: one.start + 30 * MINUTE }, T0);
    const [first, second] = store.view(T0).sessions.filter((s) => s.appId === 1);
    expect(await store.setNote({ session: first.id }, "whole", T0)).toBe(true);
    expect(kv.dump().notes).toHaveLength(1);
    expect(await store.setNote({ session: first.id }, "", T0)).toBe(true);
    await store.compact(T0);
    expect(texts(await HistoryStore.open(kv))).toEqual([[second.id, "whole"]]);
  });

  it("joins the others' in the session made of them, each once", async () => {
    const later = played("1@9", one.end + HOUR);
    const { store } = await historyOf([one, later]);
    await store.setNote({ session: one.id }, "the door", T0);
    await store.setNote({ session: later.id }, "the boss", T0 + 1);
    await store.revise({ kind: "split", session: one.id, cut: one.start + 30 * MINUTE }, T0);
    const sessions = store.view(T0).sessions.map((s) => s.id);
    expect((await store.revise({ kind: "join", sessions }, T0)).ok).toBe(true);
    const [joined] = store.view(T0).sessions;
    expect(notesOf(store)?.sessions).toEqual([
      { session: joined.id, text: "the door\nthe boss", at: T0 + 1 },
    ]);
  });

  it("goes when its session folds into the day's total", async () => {
    const { kv, store } = await historyOf([old, one]);
    await store.setGameState(3, "paused", ACCOUNT, T0);
    await store.setNote({ session: old.id }, "long ago", T0);
    await store.setNote({ session: one.id }, "lately", T0);
    const later = T0 + 15 * DAY;
    await store.compact(later);
    expect(store.view(later)).toMatchObject({ sessions: [{ id: one.id }], daily: [{ appId: 3 }] });
    expect(texts(store, later)).toEqual([[one.id, "lately"]]);
    expect(kv.dump().notes).toHaveLength(2);
    await store.compact(later + 30 * DAY);
    expect(notesOf(store, later + 30 * DAY)).toMatchObject({
      states: [{ appId: 3 }],
      sessions: [],
    });
    expect(kv.dump().notes).toHaveLength(1);
  });

  it("leaves its key empty when it was all there was", async () => {
    const { kv, store } = await historyOf([old]);
    await store.setNote({ session: old.id }, "long ago", T0);
    await store.compact(T0 + 15 * DAY);
    expect(kv.dump().notes).toEqual([]);
    expect(store.view(T0 + 15 * DAY)).not.toHaveProperty("notes");
    expect((await HistoryStore.open(kv)).view(T0 + 15 * DAY)).not.toHaveProperty("notes");
  });

  it("stays while the game of its session runs on", async () => {
    const { store } = await historyOf([]);
    await store.startRun();
    await store.append({ kind: "app.start", appId: 5 }, T0 - 2 * HOUR, 0);
    await store.append({ kind: "app.stop", appId: 5 }, T0 - HOUR, HOUR);
    const [{ id: session }] = store.view(T0).sessions;
    expect(await store.setNote({ session }, "before the break", T0)).toBe(true);
    await store.append({ kind: "app.start", appId: 5 }, T0 - HOUR + MINUTE, HOUR + MINUTE);
    expect(store.view(T0)).toMatchObject({ sessions: [], open: [{ id: session }] });
    await store.compact(T0);
    await store.append({ kind: "app.stop", appId: 5 }, T0, 2 * HOUR);
    expect(texts(store, T0 + MINUTE)).toEqual([[session, "before the break"]]);
  });
});

describe("the states and notes in the history", () => {
  it("go with a purge, every one of them, and their numbers go on", async () => {
    const { kv, store } = await historyOf();
    await store.setGameState(1, "finished", ACCOUNT, T0);
    await store.setNote({ appId: 1, account: ACCOUNT }, "of the game", T0);
    await store.setNote({ session: one.id }, "of the session", T0);
    await store.purge();
    expect(Object.keys(kv.dump()).sort()).toEqual(["meta", "prefs"]);
    expect(store.view(T0)).not.toHaveProperty("notes");
    await store.compact(T0);
    expect(kv.dump()).not.toHaveProperty("notes");
    const again = await HistoryStore.open(kv);
    expect(again.view(T0)).not.toHaveProperty("notes");
    expect(await again.setGameState(1, "playing", ACCOUNT, T0)).toBe(true);
    expect(notesOf(again)?.records.map((r) => r.id)).toEqual([id(903)]);
  });

  it("go with a purge whatever their key holds", async () => {
    const { kv, store } = await historyOf([one], { notes: { list: ["not read"] } });
    expect(store.view(T0)).not.toHaveProperty("notes");
    await store.purge();
    expect(kv.dump()).not.toHaveProperty("notes");
  });

  it("stay as they were when the purge is not written, and their key still follows them", async () => {
    const { kv } = await historyOf([old]);
    const storage = { down: false };
    const store = await HistoryStore.open(sometimes(kv, storage));
    await store.setNote({ session: old.id }, "long ago", T0);
    storage.down = true;
    await expect(store.purge()).rejects.toThrow();
    storage.down = false;
    expect(texts(store)).toEqual([[old.id, "long ago"]]);
    await store.compact(T0 + 15 * DAY);
    expect(kv.dump().notes).toEqual([]);
  });

  it("given after a purge are there when the history opens again", async () => {
    const { kv, store } = await historyOf();
    await store.purge();
    expect(await store.setGameState(1, "wanted", undefined, T0)).toBe(true);
    expect(await store.setNote({ appId: 1 }, "soon", T0)).toBe(true);
    const again = await HistoryStore.open(kv);
    expect(notesOf(again)).toMatchObject({ states: [{ appId: 1 }], games: [{ text: "soon" }] });
  });

  it("go on opening after an earlier build's purge, which left their key", async () => {
    const { kv, store } = await historyOf();
    await store.setGameState(1, "playing", undefined, T0);
    await store.setNote({ session: one.id }, "the long night", T0);
    await (await HistoryStore.open(asEarlierBuild(kv))).purge();
    expect(kv.dump()).toHaveProperty("notes");
    const again = await HistoryStore.open(kv);
    expect(again.view(T0)).not.toHaveProperty("notes");
    expect(Object.keys(kv.dump()).sort()).toEqual(["meta", "prefs"]);
  });

  it("stay through that purge when the history had no session to tell it by", async () => {
    const { kv, store } = await historyOf([]);
    await store.setGameState(1, "playing", undefined, T0);
    await (await HistoryStore.open(asEarlierBuild(kv))).purge();
    const again = await HistoryStore.open(kv);
    expect(notesOf(again)?.states).toMatchObject([{ appId: 1, state: "playing" }]);
  });

  it("stay as they are beside a newer history", async () => {
    const { meta } = holding([]);
    const notes = [state()];
    const newer = memoryKeyValue({ meta: { ...meta, schema: 9 }, notes });
    expect((await HistoryStore.open(newer)).status).toBe("read-only");
    expect(newer.dump().notes).toEqual(notes);
  });

  it("take no more than their share of the room, and may still shrink past it", async () => {
    const { store } = await historyOf([one], {}, { quotaBytes: 4000 });
    const full = "x".repeat(MAX_NOTE_LENGTH);
    expect(await store.setNote({ appId: 1 }, full, T0)).toBe(true);
    expect(await store.setNote({ appId: 2 }, full, T0)).toBe(false);
    expect(await store.setGameState(2, "playing", undefined, T0)).toBe(true);
    store.setPolicy({ quotaBytes: 400 });
    expect(await store.setGameState(3, "playing", undefined, T0)).toBe(false);
    expect(await store.setNote({ appId: 1 }, "short", T0)).toBe(true);
    expect(await store.setNote({ appId: 1 }, "", T0)).toBe(true);
    expect(notesOf(store)).toMatchObject({ states: [{ appId: 2 }], games: [] });
  });

  it("are read field by field, the newest of each subject", async () => {
    const notes = [
      state({ id: id(1), at: T0 }),
      state({ id: id(2), at: T0 + 1, state: "paused" }),
      state({ id: id(3), at: T0 + 1, state: "finished" }),
      state({ id: id(4), appId: 0 }),
      state({ id: "r5" }),
      state({ id: id(6), at: -1 }),
      state({ id: id(7), state: "done" as never }),
      state({ id: id(8), account: "me" }),
      { kind: "game-note", appId: 1, text: 5, id: id(9), at: T0 },
      { kind: "session-note", session: "1@5", text: "bare id", id: id(10), at: T0 },
      { kind: "wish", appId: 1, id: id(11), at: T0 },
      { kind: "constructor", id: id(12), at: T0 },
      "text",
      null,
    ];
    const { store } = await historyOf([one], { notes });
    expect(notesOf(store)).toEqual({
      states: [{ appId: 1, state: "finished", at: T0 + 1 }],
      games: [],
      sessions: [],
      records: [notes[2]],
    });
    expect(notesOf((await historyOf([one], { notes: { list: [] } })).store)).toBeUndefined();
  });

  it("never take a number twice, whatever the counter says after a restart", async () => {
    const { kv, store } = await historyOf();
    await store.setGameState(1, "playing", undefined, T0);
    await store.revise({ kind: "exclude", sessions: [one.id] }, T0);
    await store.setNote({ appId: 1 }, "a note", T0);
    const ids = (held: HistoryStore) => held.view(T0).notes?.records.map((r) => r.id);
    expect(ids(store)).toEqual([id(900), id(902)]);
    expect(store.view(T0).revised?.revisions[0].id).toBe(id(901));
    await kv.set("meta", { ...holding([]).meta, schema: 3 });
    const again = await HistoryStore.open(kv);
    await again.setGameState(2, "wanted", undefined, T0);
    expect(ids(again)).toEqual([id(900), id(902), id(903)]);
  });

  it("stay through a history that starts over", async () => {
    const notes = [state({ id: id(8, THERE), appId: 2 }), state({ id: id(7) })];
    for (const stored of [
      { meta: { schema: 0, nextSeq: 1, run: 2, device: HERE }, raw: [], sessions: [], notes },
      { raw: "garbage", daily: [], notes },
    ]) {
      const kv = memoryKeyValue(stored);
      const store = await HistoryStore.open(kv);
      expect(store.status).toBe("reset");
      expect(notesOf(store)?.states.map((s) => s.appId)).toEqual([2, 1]);
      expect(kv.dump().notes).toEqual(notes);
    }
  });

  it("keep a number past the ones they had, in the history that starts over", async () => {
    const notes = [state({ id: id(7) })];
    const meta = { schema: 0, nextSeq: 1, run: 2, device: HERE };
    const store = await HistoryStore.open(memoryKeyValue({ meta, raw: [], sessions: [], notes }));
    await store.setGameState(2, "wanted", undefined, T0);
    expect(notesOf(store)?.records.map((r) => r.id)).toEqual([id(7), id(8)]);
  });

  it.each([...Array(14).keys()])("are whole or as before, cut after %i writes", async (writes) => {
    const { kv } = await historyOf([one]);
    const store = await HistoryStore.open(cutAfter(kv, writes));
    const settled = async (change: Promise<boolean>) => change.catch(() => false);
    const taken = await settled(store.setNote({ session: one.id }, "a note", T0));
    await settled(store.setGameState(1, "playing", undefined, T0));
    await store.compact(T0).catch(() => undefined);
    const again = await HistoryStore.open(kv);
    expect(again.status).toBe("ok");
    expect(again.view(T0).sessions).toEqual([one]);
    expect(texts(again) ?? []).toEqual(taken ? [[one.id, "a note"]] : expect.any(Array));
    expect(await again.setGameState(9, "wanted", undefined, T0)).toBe(true);
    const made = again.view(T0).notes?.records.map((r) => r.id) ?? [];
    expect(new Set(made).size).toBe(made.length);
  });
});

describe("records of states and notes", () => {
  it("hold by the time they were made, and by their ids when made at once", () => {
    const [a, b, c] = [
      state({ id: id(5), at: T0 }),
      state({ id: id(4, THERE), at: T0 + 1, state: "paused" }),
      state({ id: id(9), at: T0 + 1, state: "wanted" }),
    ];
    expect(newestNotes([c, a, b])).toEqual([c]);
    expect(newestNotes([b, c, a])).toEqual([c]);
    expect(newerNotes([a, b], [c])).toEqual([]);
    expect(newerNotes([c, a], [b])).toEqual([c]);
    expect(newerNotes([c], [c])).toEqual([]);
    expect(newerNotes([a], [])).toEqual([a]);
  });

  it("check as a state, a note of a game or a note of a session", () => {
    const session = `${HERE}/1@5`;
    expect(isNoteRecord(state())).toBe(true);
    expect(isNoteRecord(state({ state: null }))).toBe(true);
    expect(isNoteRecord({ kind: "game-note", appId: 1, text: "", id: id(1), at: 0 })).toBe(true);
    expect(isNoteRecord({ kind: "session-note", session, text: "a", id: id(1), at: 0 })).toBe(true);
    expect(isNoteRecord({ kind: "session-note", session, id: id(1), at: 0 })).toBe(false);
    expect(isNoteRecord({ kind: "state", appId: 1, id: id(1), at: 0 })).toBe(false);
    expect(isNoteRecord({ appId: 1, state: "playing", id: id(1), at: 0 })).toBe(false);
  });
});
