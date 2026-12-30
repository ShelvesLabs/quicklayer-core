import { describe, expect, it } from "vitest";
import { sharedEngine } from "../../src/capture/shared-engine";
import { type AccountSource, type CaptureSource, createEngine } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import { DAY, HOUR } from "../../src/shared/time";
import { manualTime, T0 } from "../../src/testing/time";
import { ACCOUNT, HERE, holding, OTHER, played, THERE } from "../history/changes";

const one = played("1@5", T0 - DAY);
const two = played("2@6", T0 - 2 * DAY);
const quiet: CaptureSource = { id: "quiet", start: () => ({ stop: () => undefined }) };
const signedIn: AccountSource = { current: () => ACCOUNT, onChange: () => () => undefined };

interface Start {
  readonly device?: string;
  readonly account?: AccountSource | null;
  readonly schema?: number;
  readonly started?: boolean;
}

async function engineWith({ device = HERE, account = signedIn, schema = 2, started }: Start = {}) {
  const time = manualTime();
  const meta = { ...holding([]).meta, device, schema };
  const kv = memoryKeyValue(holding(device === HERE ? [one, two] : [], { meta }));
  const engine = createEngine({
    kv,
    storage: "memory",
    source: quiet,
    ...(account && { account }),
    clock: time.clock,
    scheduler: time.scheduler,
    data: { restorePoints: memoryKeyValue() },
  });
  if (started !== false) await engine.start();
  return { engine, kv, time };
}

type Engine = Awaited<ReturnType<typeof engineWith>>["engine"];

const notesOf = (engine: Engine) => engine.historyView()?.view.notes;
const states = (engine: Engine) =>
  notesOf(engine)?.states.map((s) => [s.appId, s.account ?? null, s.state]);
const games = (engine: Engine) =>
  notesOf(engine)?.games.map((n) => [n.appId, n.account ?? null, n.text]);
const sessions = (engine: Engine) => notesOf(engine)?.sessions.map((n) => [n.session, n.text]);
const points = async (engine: Engine) => (await engine.restorePoints())?.length;

async function backupOf(engine: Engine): Promise<string> {
  const backup = await engine.backupFile();
  return backup?.ok ? backup.text : "";
}

describe("states and notes through the engine", () => {
  it("are read by every view as soon as they are kept", async () => {
    const { engine, kv } = await engineWith();
    const { revision, historyBytes } = engine.state.get();
    expect(await engine.setGameState(1, "playing")).toBe(true);
    const first = engine.state.get();
    expect(first.revision).toBeGreaterThan(revision);
    expect(first.historyBytes).toBeGreaterThan(historyBytes);
    expect(await engine.setNote({ session: one.id }, " Got the lantern ")).toBe(true);
    expect(engine.state.get().revision).toBeGreaterThan(first.revision);
    expect(states(engine)).toEqual([[1, ACCOUNT, "playing"]]);
    expect(sessions(engine)).toEqual([[one.id, "Got the lantern"]]);
    expect(kv.dump().notes).toHaveLength(2);
    expect(await points(engine)).toBe(0);
  });

  it("are of the account signed in unless another is said, or none", async () => {
    const { engine } = await engineWith();
    await engine.setGameState(1, "playing");
    await engine.setGameState(1, "paused", OTHER);
    await engine.setGameState(1, "wanted", null);
    await engine.setNote({ appId: 1 }, "mine");
    await engine.setNote({ appId: 1, account: OTHER }, "theirs");
    await engine.setNote({ appId: 1, account: null }, "nobody's");
    expect(states(engine)).toEqual([
      [1, ACCOUNT, "playing"],
      [1, OTHER, "paused"],
      [1, null, "wanted"],
    ]);
    expect(games(engine)).toEqual([
      [1, ACCOUNT, "mine"],
      [1, OTHER, "theirs"],
      [1, null, "nobody's"],
    ]);
    const nobody = await engineWith({ account: null });
    await nobody.engine.setGameState(1, "finished");
    expect(states(nobody.engine)).toEqual([[1, null, "finished"]]);
  });

  it("go one after another, each under a number of its own", async () => {
    const { engine } = await engineWith();
    const kept = await Promise.all([
      engine.setGameState(1, "playing"),
      engine.setGameState(2, "wanted"),
      engine.setNote({ appId: 1 }, "a note"),
      engine.setGameState(1, null),
    ]);
    expect(kept).toEqual([true, true, true, true]);
    expect(notesOf(engine)?.records.map((r) => r.id)).toEqual(
      [902, 903, 904].map((n) => `${HERE}/r${n}`),
    );
    expect(states(engine)).toEqual([[2, ACCOUNT, "wanted"]]);
  });

  it("are refused before the history opens, and where the history refuses", async () => {
    const closed = await engineWith({ started: false });
    expect(await closed.engine.setGameState(1, "playing")).toBe(false);
    expect(await closed.engine.setNote({ appId: 1 }, "no")).toBe(false);
    const { engine } = await engineWith();
    const { revision } = engine.state.get();
    expect(await engine.setGameState(0, "playing")).toBe(false);
    expect(await engine.setGameState(1, "playing", "me")).toBe(false);
    expect(await engine.setNote({ session: "9@9" }, "no")).toBe(false);
    expect(await engine.setNote({ appId: 1 }, "x".repeat(501))).toBe(false);
    expect(engine.state.get().revision).toBe(revision);
    expect(notesOf(engine)).toBeUndefined();
    const newer = await engineWith({ schema: 9 });
    expect(newer.engine.state.get().storeStatus).toBe("read-only");
    expect(await newer.engine.setGameState(1, "playing")).toBe(false);
  });

  it("are refused to an edition in line for the capture, which reads the holder's", async () => {
    const [first, second] = [(await engineWith()).engine, (await engineWith()).engine];
    const channel = {};
    const holder = sharedEngine(first, channel, "first");
    holder.follow({ held: true });
    const { engine } = sharedEngine(second, channel, "second");
    expect(await engine.setGameState(1, "playing")).toBe(false);
    expect(await engine.setNote({ appId: 1 }, "no")).toBe(false);
    expect(await holder.engine.setGameState(1, "finished")).toBe(true);
    expect(await holder.engine.setNote({ session: one.id }, "the holder's")).toBe(true);
    expect([states(engine), sessions(engine)]).toEqual([
      [[1, ACCOUNT, "finished"]],
      [[one.id, "the holder's"]],
    ]);
    expect(notesOf(second)).toBeUndefined();
  });

  it("go back to what a restore point had", async () => {
    const { engine } = await engineWith();
    await engine.setGameState(1, "playing");
    await engine.setNote({ session: one.id }, "before");
    await engine.makeRestorePoint();
    await engine.setGameState(1, "finished");
    await engine.setNote({ session: one.id }, "");
    await engine.setNote({ appId: 2 }, "after");
    const [point] = (await engine.restorePoints()) ?? [];
    expect(await engine.useRestorePoint(point.id)).toBe("restored");
    expect(states(engine)).toEqual([[1, ACCOUNT, "playing"]]);
    expect([sessions(engine), games(engine)]).toEqual([[[one.id, "before"]], []]);
  });

  it("go with a restore point older than the first of them, and are in the one taken then", async () => {
    const { engine, kv } = await engineWith();
    await engine.makeRestorePoint();
    await engine.setGameState(1, "playing");
    await engine.setNote({ session: one.id }, "after");
    await engine.makeRestorePoint();
    const [newer, older] = (await engine.restorePoints()) ?? [];
    expect(await engine.useRestorePoint(older.id)).toBe("restored");
    expect(notesOf(engine)).toBeUndefined();
    expect(kv.dump()).not.toHaveProperty("notes");
    expect(await engine.useRestorePoint(newer.id)).toBe("restored");
    expect([states(engine), sessions(engine)]).toEqual([
      [[1, ACCOUNT, "playing"]],
      [[one.id, "after"]],
    ]);
  });

  it("go when the history is deleted, and the restore point of before has them", async () => {
    const { engine, kv } = await engineWith();
    await engine.setGameState(1, "finished");
    await engine.setNote({ appId: 1 }, "of the game");
    await engine.setNote({ session: one.id }, "of the session");
    expect(await engine.purge()).toBe(true);
    expect(engine.historyView()?.view).toMatchObject({ sessions: [] });
    expect(notesOf(engine)).toBeUndefined();
    expect(kv.dump()).not.toHaveProperty("notes");
    expect(await engine.setGameState(2, "wanted")).toBe(true);
    const [before] = ((await engine.restorePoints()) ?? []).slice(-1);
    expect(await engine.useRestorePoint(before.id)).toBe("restored");
    expect([states(engine), games(engine), sessions(engine)]).toEqual([
      [[1, ACCOUNT, "finished"]],
      [[1, ACCOUNT, "of the game"]],
      [[one.id, "of the session"]],
    ]);
  });
});

describe("states and notes from one device to another", () => {
  it("go whole in the full backup, and join by the newest", async () => {
    const [here, there] = [await engineWith(), await engineWith({ device: THERE })];
    await here.engine.setGameState(1, "playing");
    await here.engine.setNote({ appId: 1 }, "of the game");
    await here.engine.setNote({ session: one.id }, "of the session");
    there.time.advance(HOUR);
    await there.engine.setGameState(1, "finished");
    const text = await backupOf(here.engine);
    const { revision } = there.engine.state.get();
    expect(await there.engine.restoreBackup(text)).toMatchObject({ sessions: 2, notes: 2 });
    expect(await there.engine.restoreBackup(text)).toEqual({
      sessions: 0,
      daily: 0,
      malformed: 0,
      settings: false,
    });
    expect(there.engine.state.get().revision).toBeGreaterThan(revision);
    expect(states(there.engine)).toEqual([[1, ACCOUNT, "finished"]]);
    expect(games(there.engine)).toEqual([[1, ACCOUNT, "of the game"]]);
    expect(sessions(there.engine)).toEqual([[`${HERE}/${one.id}`, "of the session"]]);
    expect(await here.engine.restoreBackup(await backupOf(there.engine))).toMatchObject({
      sessions: 0,
      states: 1,
    });
    expect(notesOf(here.engine)?.records).toEqual(notesOf(there.engine)?.records);
  });

  it("leave behind the note of a session the other device does not take", async () => {
    const [here, there] = [await engineWith(), await engineWith({ device: THERE })];
    await here.engine.setNote({ session: one.id }, "of the first");
    await here.engine.setNote({ session: two.id }, "of the second");
    await there.engine.restoreBackup(await backupOf(here.engine));
    const gone = `${HERE}/${one.id}`;
    expect(await there.engine.removeForGood([gone], { withoutRestorePoint: true })).toBe(true);
    expect(sessions(there.engine)).toEqual([[`${HERE}/${two.id}`, "of the second"]]);
    await here.engine.setNote({ session: one.id }, "written again");
    const again = await there.engine.restoreBackup(await backupOf(here.engine));
    expect(again).toMatchObject({ sessions: 0 });
    expect(again).not.toHaveProperty("notes");
    expect(sessions(there.engine)).toEqual([[`${HERE}/${two.id}`, "of the second"]]);
  });

  it("go in the history file as states alone, told before and after", async () => {
    const [here, there] = [await engineWith(), await engineWith({ device: THERE })];
    await here.engine.setGameState(1, "playing");
    await here.engine.setGameState(2, "wanted", null);
    await here.engine.setNote({ appId: 1 }, "of the game");
    const text = here.engine.exportFile()?.text ?? "";
    expect(there.engine.previewText(text)).toMatchObject({ sessions: { added: 2 }, states: 2 });
    const { revision } = there.engine.state.get();
    expect(await there.engine.importText(text)).toMatchObject({ sessions: 2, states: 2 });
    expect(states(there.engine)).toEqual([
      [1, ACCOUNT, "playing"],
      [2, null, "wanted"],
    ]);
    expect(games(there.engine)).toEqual([]);
    await here.engine.setGameState(2, null, null);
    const later = here.engine.exportFile()?.text ?? "";
    expect(await there.engine.importText(later)).toEqual({
      sessions: 0,
      daily: 0,
      malformed: 0,
      states: 1,
    });
    expect(there.engine.state.get().revision).toBeGreaterThan(revision + 1);
    expect(states(there.engine)).toEqual([[1, ACCOUNT, "playing"]]);
  });
});
