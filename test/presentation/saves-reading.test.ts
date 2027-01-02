import { describe, expect, it, vi } from "vitest";
import { createStore, DAY } from "../../src/index";
import {
  createSavesReading,
  type SavesFeed,
  type SavesList,
  type SavesMissing,
} from "../../src/presentation/index";
import {
  LOOK,
  runningEngine,
  savesSource,
  settingsPort,
  START,
  STATUS,
  settle,
} from "./progress-kit";

const GAME = { appId: 620, start: START };
const ACCEPTED = { savesAccepted: true };
const ON = { ...ACCEPTED, readSaves: true, savesListDays: 7 };

function readingOver(values = {}, saves = savesSource()) {
  const engine = runningEngine();
  const settings = settingsPort(values).port;
  const onError = vi.fn();
  const reading = createSavesReading({ saves, settings, engine: engine as never, onError });
  return { saves, engine, settings, onError, reading, list: reading.list as SavesList };
}

/** An answer the test gives when it wants. */
function later<T>() {
  let give: (value: T) => void = () => undefined;
  const answer = new Promise<T>((done) => (give = done));
  return { answer, give };
}

describe("the save reading", () => {
  it("asks nothing while it is off", async () => {
    const { saves, engine, reading } = readingOver();
    reading.follow();
    await engine.run(GAME);
    await engine.run(null);
    expect(await reading.check(620)).toBeUndefined();
    for (const call of Object.values(saves)) expect(call).not.toHaveBeenCalled();
  });

  it("checks the list as it is turned on, at the chosen days, and at once when asked", async () => {
    const { saves, settings, reading, list } = readingOver({ ...ACCEPTED, savesListDays: 14 });
    reading.follow();
    settings.set("readSaves", true);
    expect(list.state.get().checking).toBe(true);
    await settle();
    expect(list.state.get()).toEqual({
      known: 3,
      installed: 5,
      checkedAt: 1000,
      checking: false,
      failed: false,
      erasing: false,
    });
    settings.set("reentry", true);
    list.checkNow();
    expect(saves.refresh.mock.calls).toEqual([
      [{ everyDays: 14, force: false }],
      [{ everyDays: 14, force: true }],
    ]);
  });

  it("checks the list at the setting's default days where the settings hold none", async () => {
    const { saves, reading } = readingOver({ ...ACCEPTED, readSaves: true });
    reading.follow();
    await settle();
    expect(saves.refresh).toHaveBeenCalledWith({ everyDays: 7, force: false });
  });

  it("looks at a game's saves as its session starts and ends", async () => {
    const { saves, engine, settings, reading } = readingOver(ON);
    reading.follow();
    await engine.run(GAME);
    await engine.run(GAME);
    expect(saves.sessionStart.mock.calls).toEqual([[620, START]]);
    expect(await reading.firstLook(620)).toBe(LOOK);
    expect(await reading.firstLook(7)).toBeUndefined();
    expect((await reading.check(620))?.saved).toBe(true);
    await engine.run({ appId: 7, start: START + 1 });
    await settle();
    expect(saves.sessionEnd.mock.calls).toEqual([[620]]);
    settings.set("readSaves", false);
    await settle();
    expect(saves.sessionEnd.mock.calls).toEqual([[620]]);
    expect(await reading.firstLook(7)).toBeUndefined();
  });

  it("reads nothing until the user accepts what it reads", async () => {
    const { saves, engine, settings, reading } = readingOver({ readSaves: true });
    reading.follow();
    await engine.run(GAME);
    expect(reading.active.get().on).toBe(false);
    for (const call of Object.values(saves)) expect(call).not.toHaveBeenCalled();
    settings.set("savesAccepted", true);
    await settle();
    expect(reading.active.get().on).toBe(true);
    expect(saves.sessionStart).toHaveBeenCalledTimes(1);
  });

  it("looks at no save once turned off, with the first look still to come", async () => {
    const { saves, engine, settings, reading, list } = readingOver(ON);
    const look = later<typeof LOOK>();
    saves.sessionStart.mockReturnValueOnce(look.answer);
    reading.follow();
    await settle();
    await engine.run(GAME);
    settings.set("readSaves", false);
    look.give(LOOK);
    await settle();
    await engine.run(null);
    expect(saves.sessionStart).toHaveBeenCalledTimes(1);
    expect(saves.sessionCheck).not.toHaveBeenCalled();
    expect(saves.sessionEnd).not.toHaveBeenCalled();
    expect(list.state.get().checking).toBe(false);
  });

  it("leaves unheard the list's answer that comes once turned off", async () => {
    const { saves, settings, reading, list } = readingOver(ON);
    const status = later<Awaited<ReturnType<typeof saves.refresh>>>();
    saves.refresh.mockReturnValueOnce(status.answer);
    reading.follow();
    settings.set("readSaves", false);
    status.give({ ...STATUS, fetched: "updated" });
    await settle();
    expect(list.state.get()).toMatchObject({ checkedAt: null, known: 0, checking: false });
  });

  it("asks for the list once when turned off and on again before the answer", async () => {
    const { saves, settings, reading, list } = readingOver(ON);
    reading.follow();
    settings.set("readSaves", false);
    settings.set("readSaves", true);
    expect(list.state.get().checking).toBe(true);
    await settle();
    expect(saves.refresh).toHaveBeenCalledTimes(1);
    expect(list.state.get()).toMatchObject({ known: 3, checking: false });
  });

  it("looks at the chosen days again as a session ends and as they change", async () => {
    const { saves, engine, settings, reading } = readingOver(ON);
    reading.follow();
    await engine.run(GAME);
    expect(saves.refresh).toHaveBeenCalledTimes(1);
    await engine.run(null);
    expect(saves.refresh).toHaveBeenCalledTimes(2);
    settings.set("savesListDays", 1);
    expect(saves.refresh).toHaveBeenLastCalledWith({ everyDays: 1, force: false });
  });

  it("ends a session before the same game's next one starts", async () => {
    const { saves, engine, reading } = readingOver(ON);
    const asked: string[] = [];
    const first = later<typeof LOOK>();
    const second = { ...LOOK, lastSaveAt: START };
    saves.sessionStart.mockImplementationOnce(() => {
      asked.push("start");
      return first.answer;
    });
    saves.sessionStart.mockImplementationOnce(async () => {
      asked.push("start");
      return second;
    });
    saves.sessionEnd.mockImplementationOnce(async () => {
      asked.push("end");
      throw new Error("gone");
    });
    reading.follow();
    await engine.run(GAME);
    await engine.run(null);
    await engine.run({ ...GAME, start: START + DAY });
    expect(asked).toEqual(["start"]);
    first.give(LOOK);
    expect(await reading.firstLook(620)).toBe(second);
    expect(asked).toEqual(["start", "end", "start"]);
  });

  it("checks no session that ended while its first look was to come", async () => {
    const { saves, engine, reading } = readingOver(ON);
    const look = later<typeof LOOK>();
    saves.sessionStart.mockReturnValueOnce(look.answer);
    reading.follow();
    await engine.run(GAME);
    const checked = reading.check(620);
    await engine.run(null);
    look.give(LOOK);
    expect(await checked).toBeUndefined();
    expect(saves.sessionCheck).not.toHaveBeenCalled();
  });

  it("checks no session the engine cannot compare", async () => {
    const { saves, engine, reading } = readingOver(ON, savesSource({ ...LOOK, tracking: false }));
    reading.follow();
    await engine.run(GAME);
    expect(await reading.check(620)).toBeUndefined();
    expect(saves.sessionCheck).not.toHaveBeenCalled();
  });

  it("says that the list's check failed, whether it was answered or not", async () => {
    const { saves, onError, reading, list } = readingOver(ON);
    const offline = new Error("offline");
    saves.refresh.mockRejectedValueOnce(offline);
    reading.follow();
    await settle();
    expect(list.state.get()).toMatchObject({ failed: true, checking: false });
    expect(onError.mock.calls).toEqual([["the list of save places", offline]]);
    saves.refresh.mockResolvedValueOnce({
      ...STATUS,
      problem: "offline",
      fetched: "updated",
    });
    list.checkNow();
    await settle();
    expect(list.state.get()).toMatchObject({ failed: true, known: 3 });
    list.checkNow();
    await settle();
    expect(list.state.get().failed).toBe(false);
  });

  it("erases what is kept once nothing asked before can write it again", async () => {
    const { saves, settings, reading, list } = readingOver(ON);
    const answer = later<Awaited<ReturnType<typeof saves.refresh>>>();
    reading.follow();
    await settle();
    saves.refresh.mockReturnValueOnce(answer.answer);
    list.checkNow();
    settings.set("readSaves", false);
    const erased = list.erase?.();
    await settle();
    expect(saves.clear).not.toHaveBeenCalled();
    expect(list.state.get().erasing).toBe(true);
    answer.give({ ...STATUS, fetched: "updated" });
    expect(await erased).toBe(true);
    expect(list.state.get()).toMatchObject({ known: 0, checkedAt: null, erasing: false });
  });

  it("says when what is kept could not be erased", async () => {
    const { saves, onError, reading, list } = readingOver(ON);
    reading.follow();
    await settle();
    saves.clear.mockResolvedValueOnce({ ...STATUS, list: "missing", cleared: false });
    expect(await list.erase?.()).toBe(false);
    const gone = new Error("gone");
    saves.clear.mockRejectedValueOnce(gone);
    expect(await list.erase?.()).toBe(false);
    expect(onError).toHaveBeenCalledWith("the end of what the reading keeps", gone);
    expect(list.state.get()).toMatchObject({ known: 3, erasing: false });
  });

  it("tells which look failed", async () => {
    const { saves, engine, onError, reading } = readingOver(ON);
    const gone = new Error("gone");
    reading.follow();
    await engine.run(GAME);
    saves.sessionCheck.mockRejectedValueOnce(gone);
    expect(await reading.check(620)).toBeUndefined();
    saves.sessionEnd.mockRejectedValueOnce(gone);
    saves.sessionStart.mockRejectedValueOnce(gone);
    await engine.run({ appId: 7, start: START });
    expect(await reading.firstLook(7)).toBeUndefined();
    expect(onError.mock.calls.map(([where]) => where).sort()).toEqual([
      "a check of the saves",
      "a session's first look at the saves",
      "a session's saves",
    ]);
  });

  it("follows nothing once stopped", async () => {
    const { saves, engine, settings, reading } = readingOver(ACCEPTED);
    reading.follow()();
    settings.set("readSaves", true);
    await engine.run(GAME);
    expect(saves.refresh).not.toHaveBeenCalled();
    expect(saves.sessionStart).not.toHaveBeenCalled();
  });
});

describe("the save reading through another plugin", () => {
  function throughPlugin(missing: SavesMissing | null) {
    const state = createStore({ missing });
    const saves = {
      through: { name: () => "the Reader", state },
      sessionStart: vi.fn(async () => ({ tracking: true, lastSaveAt: START - DAY })),
      sessionCheck: vi.fn(async () => ({ saved: false })),
    } satisfies SavesFeed;
    const engine = runningEngine();
    const settings = settingsPort(ON).port;
    const reading = createSavesReading({ saves, settings, engine: engine as never });
    reading.follow();
    return { state, saves, engine, reading };
  }

  it("has no list, and no end to tell", async () => {
    const { saves, engine, reading } = throughPlugin(null);
    expect(reading.list).toBeUndefined();
    expect(reading.through?.name()).toBe("the Reader");
    await engine.run(GAME);
    expect(await reading.check(620)).toEqual({ saved: false });
    await engine.run(null);
    await engine.run(GAME);
    expect(saves.sessionStart).toHaveBeenCalledTimes(2);
  });

  it("asks nothing while the plugin is missing, and goes on once it is there", async () => {
    const { state, saves, engine, reading } = throughPlugin("absent");
    await engine.run(GAME);
    expect(reading.active.get().on).toBe(false);
    expect(saves.sessionStart).not.toHaveBeenCalled();
    state.set({ missing: null });
    expect(reading.active.get().on).toBe(true);
    expect((await reading.firstLook(620))?.lastSaveAt).toBe(START - DAY);
    state.set({ missing: "off" });
    expect(reading.active.get().on).toBe(false);
    expect(await reading.check(620)).toBeUndefined();
  });
});
