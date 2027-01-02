import type { GameAchievements } from "@open-gaming-tools/game-progress";
import { describe, expect, it, vi } from "vitest";
import { DAY, HOUR, MINUTE, type PlayHistory } from "../../src/index";
import {
  createReentry,
  createSavesReading,
  isReturn,
  pastPlay,
  REENTRY_CHECK_MS,
  REENTRY_LOOK_MS,
} from "../../src/presentation/index";
import {
  changes,
  LOOK,
  runningEngine,
  savesSource,
  settingsPort,
  START,
  settle,
} from "./progress-kit";

const UTC = { tzOffsetMin: () => 0 };
const GAME = { appId: 620, start: START };

const session = (appId: number, end: number, activeMs = HOUR, account?: string) =>
  ({ id: `${appId}-${end}`, appId, start: end - activeMs, end, activeMs, account }) as never;
const day = (appId: number, end: number, sessions: number) =>
  ({ appId, device: "", start: end - 5 * HOUR, end, activeMs: sessions * HOUR, sessions }) as never;

const holding = (play: Partial<PlayHistory>): PlayHistory => ({
  device: "",
  sessions: [],
  open: [],
  daily: [],
  ...play,
});

describe("a session that is a return", () => {
  it("starts the chosen days after the last one ended, and not an hour before", () => {
    expect(isReturn(0, 3 * DAY, 3, UTC)).toBe(true);
    expect(isReturn(0, 3 * DAY - HOUR, 3, UTC)).toBe(false);
  });

  it("or, for the next day, on a later local day, each instant in its own time zone", () => {
    const [late, early] = [Date.UTC(2026, 0, 1, 23), Date.UTC(2026, 0, 2, 1)];
    expect(isReturn(late, early, 0, UTC)).toBe(true);
    expect(isReturn(late, early, 0, { tzOffsetMin: () => 180 })).toBe(false);
    const travelled = { tzOffsetMin: (at: number) => (at === late ? -120 : 0) };
    expect(isReturn(late, early, 0, travelled)).toBe(false);
  });
});

describe("the play before a session", () => {
  it("joins the sessions and the folded days of every id of the game", () => {
    const history = holding({
      sessions: [session(620, 90 * DAY), session(621, 95 * DAY, 2 * HOUR), session(7, 96 * DAY)],
      daily: [day(620, 40 * DAY, 3)],
    });
    expect(pastPlay(history, [620, 621], 100 * DAY)).toEqual({
      end: 95 * DAY,
      last: { start: 95 * DAY - 2 * HOUR, activeMs: 2 * HOUR },
      activeMs: 6 * HOUR,
      sessions: 5,
    });
  });

  it("ends with the last folded day, whose session is known only when it was alone", () => {
    const of = (sessions: number) =>
      pastPlay(holding({ daily: [day(620, 40 * DAY, sessions)] }), [620], 100 * DAY);
    expect(of(2)).toEqual({ end: 40 * DAY, last: undefined, activeMs: 2 * HOUR, sessions: 2 });
    expect(of(1)?.last).toEqual({ start: 40 * DAY - 5 * HOUR, activeMs: HOUR });
  });

  it("is nothing for a game with no session that ended before", () => {
    expect(pastPlay(holding({ sessions: [session(620, 9)] }), [620], 5)).toBeUndefined();
  });
});

const GAME_ACHIEVEMENTS: GameAchievements = {
  appId: 620,
  unlocked: 2,
  total: 10,
  readAt: 0,
  marks: [{ id: "a", unlocked: true, hidden: false, kind: "recent" }],
};

interface Case {
  readonly history?: Partial<PlayHistory>;
  readonly accounts?: readonly string[];
  readonly values?: Record<string, boolean | number>;
  readonly look?: typeof LOOK;
}

function reentryOver({ history, accounts, values, look }: Case = {}) {
  const saves = savesSource(look);
  const engine = runningEngine(history ?? { sessions: [session(621, START - 5 * DAY)] }, accounts);
  const settings = settingsPort({
    readSaves: true,
    savesAccepted: true,
    reentry: true,
    reentryAfter: 3,
    ...values,
  }).port;
  const reading = createSavesReading({ saves, settings, engine: engine as never });
  const achievements = {
    read: vi.fn(async () => GAME_ACHIEVEMENTS as typeof GAME_ACHIEVEMENTS | undefined),
  };
  const timers = new Set<() => void>();
  const every = vi.fn((run: () => void, _ms: number) => {
    timers.add(run);
    return () => void timers.delete(run);
  });
  const onError = vi.fn();
  const reentry = createReentry({
    achievements,
    reading,
    settings,
    engine: engine as never,
    clock: UTC,
    every,
    onError,
  });
  reading.follow();
  const stop = reentry.follow();
  const tick = async () => {
    for (const run of timers) run();
    await settle();
  };
  const shown = () => reentry.state.get().reentry;
  return {
    saves,
    engine,
    settings,
    achievements,
    timers,
    every,
    onError,
    reentry,
    stop,
    tick,
    shown,
  };
}

describe("Reentry", () => {
  it("opens for a game back after the days, whichever id was played", async () => {
    const r = reentryOver();
    await r.engine.run(GAME);
    expect(r.shown()).toEqual({
      appId: 620,
      open: true,
      start: START,
      past: {
        end: START - 5 * DAY,
        last: { start: START - 5 * DAY - HOUR, activeMs: HOUR },
        activeMs: HOUR,
        sessions: 1,
      },
      savedAt: START - 6 * DAY,
      achievements: undefined,
    });
    expect(r.achievements.read).not.toHaveBeenCalled();
    await r.engine.run(null);
    expect(r.shown()).toBeNull();
  });

  it("stays out of a game played within the days, and of one never played", async () => {
    for (const sessions of [[session(620, START - DAY)], []]) {
      const r = reentryOver({ history: { sessions } });
      await r.engine.run(GAME);
      expect(r.shown()).toBeNull();
      expect(r.timers.size).toBe(0);
    }
  });

  it("counts the play of who is signed in", async () => {
    const sessions = [
      session(620, START - 5 * DAY, HOUR, "a"),
      session(620, START - DAY, HOUR, "b"),
    ];
    const r = reentryOver({ history: { sessions }, accounts: ["a", "b"] });
    await r.engine.run(GAME);
    expect(r.shown()?.past.end).toBe(START - 5 * DAY);
  });

  it("names no save made since the session started", async () => {
    const r = reentryOver({ look: { ...LOOK, lastSaveAt: START + MINUTE } });
    await r.engine.run(GAME);
    expect(r.shown()?.savedAt).toBeUndefined();
  });

  it("goes with either switch", async () => {
    for (const id of ["readSaves", "reentry"]) {
      const r = reentryOver();
      await r.engine.run(GAME);
      r.settings.set(id, false);
      expect(r.shown()).toBeNull();
      expect(r.timers.size).toBe(0);
    }
  });

  it("brings the achievements with the bar on, and keeps them shrunk only when asked", async () => {
    const r = reentryOver({ values: { reentryBar: true } });
    await r.engine.run(GAME);
    expect(r.shown()?.achievements).toMatchObject({ unlocked: 2, total: 10 });
    r.reentry.shrink();
    expect(r.shown()).toMatchObject({ open: false, achievements: undefined });
    r.settings.set("reentryKeepBar", true);
    expect(r.shown()).toMatchObject({ open: false, achievements: { total: 10 } });
    r.reentry.reopen();
    expect(r.shown()?.open).toBe(true);
    expect(r.achievements.read).toHaveBeenCalledTimes(1);
  });

  it("brings and takes the bar as its switch turns while it is shown", async () => {
    const r = reentryOver();
    await r.engine.run(GAME);
    r.settings.set("reentryBar", true);
    await settle();
    expect(r.shown()).toMatchObject({ open: true, achievements: { total: 10 } });
    r.settings.set("reentryBar", false);
    expect(r.shown()).toMatchObject({ open: true, achievements: undefined });
    r.settings.set("reentryBar", true);
    r.settings.set("reentry", false);
    await settle();
    expect(r.shown()).toBeNull();
    expect(r.achievements.read).toHaveBeenCalledTimes(2);
  });

  it("opens without a bar for a game with no achievements", async () => {
    const r = reentryOver({ values: { reentryBar: true } });
    r.achievements.read.mockResolvedValueOnce({ ...GAME_ACHIEVEMENTS, total: 0, marks: [] });
    await r.engine.run(GAME);
    expect(r.shown()).toMatchObject({ open: true, achievements: undefined });
    expect(r.onError).not.toHaveBeenCalled();
  });

  it("opens without achievements that cannot be read, and tells it once", async () => {
    const r = reentryOver({ values: { reentryBar: true } });
    r.achievements.read.mockResolvedValueOnce(undefined);
    await r.engine.run(GAME);
    expect(r.shown()).toMatchObject({ open: true, achievements: undefined });
    expect(r.onError.mock.calls).toEqual([["the achievements", expect.any(Error)]]);
  });

  it("shrinks at the first new save alone", async () => {
    const r = reentryOver();
    await r.engine.run(GAME);
    expect(r.every).toHaveBeenCalledWith(expect.any(Function), REENTRY_CHECK_MS);
    await r.tick();
    expect(r.shown()?.open).toBe(false);
    r.reentry.reopen();
    await r.tick();
    expect(r.shown()?.open).toBe(true);
    expect(r.saves.sessionCheck).toHaveBeenCalledTimes(1);
  });

  it("looks for a new save only while it is open", async () => {
    const r = reentryOver();
    await r.engine.run(GAME);
    r.reentry.shrink();
    expect(r.timers.size).toBe(0);
    r.reentry.reopen();
    expect(r.shown()?.open).toBe(true);
    expect(r.timers.size).toBe(0);
  });

  it("stays open once the user opened it again, with a look at the saves under way", async () => {
    const r = reentryOver();
    await r.engine.run(GAME);
    let answer: (found: ReturnType<typeof changes>) => void = () => undefined;
    r.saves.sessionCheck.mockReturnValueOnce(new Promise((done) => (answer = done)));
    await r.tick();
    r.reentry.shrink();
    r.reentry.reopen();
    answer(changes(true));
    await settle();
    expect(r.shown()?.open).toBe(true);
    await r.tick();
    expect(r.shown()?.open).toBe(true);
  });

  it("stays as the user left it when the reading comes back in the same session", async () => {
    const r = reentryOver();
    await r.engine.run(GAME);
    r.reentry.shrink();
    r.settings.set("readSaves", false);
    expect(r.shown()).toBeNull();
    r.settings.set("readSaves", true);
    await settle();
    expect(r.shown()?.open).toBe(false);
    await r.engine.run({ ...GAME, start: START + 1 });
    expect(r.shown()?.open).toBe(true);
  });

  it("names no last save where the look stopped before the end", async () => {
    const r = reentryOver({ look: { ...LOOK, complete: false } });
    await r.engine.run(GAME);
    expect(r.shown()).toMatchObject({ open: true, savedAt: undefined });
    expect(r.timers.size).toBe(0);
  });

  it("stays open, and goes on looking, while a look cannot tell whether the game saved", async () => {
    const r = reentryOver();
    await r.engine.run(GAME);
    r.saves.sessionCheck.mockResolvedValueOnce({ ...changes(false), complete: false, saved: null });
    await r.tick();
    expect(r.shown()?.open).toBe(true);
    await r.tick();
    expect(r.shown()?.open).toBe(false);
  });

  it("looks for none in a session that cannot be compared", async () => {
    const r = reentryOver({ look: { ...LOOK, tracking: false } });
    await r.engine.run(GAME);
    expect(r.shown()?.open).toBe(true);
    expect(r.timers.size).toBe(0);
  });

  it("stays open through a look that fails", async () => {
    const r = reentryOver();
    await r.engine.run(GAME);
    r.saves.sessionCheck.mockRejectedValueOnce(new Error("gone"));
    await r.tick();
    expect(r.shown()?.open).toBe(true);
  });

  it("opens without a first look that takes long, and adds the last save as it comes", async () => {
    const r = reentryOver({ history: { sessions: [session(620, START - 5 * DAY)] } });
    let answer: (look: typeof LOOK) => void = () => undefined;
    r.saves.sessionStart.mockReturnValueOnce(new Promise((done) => (answer = done)));
    await r.engine.run(GAME);
    expect(r.shown()).toBeNull();
    expect(r.every).toHaveBeenCalledWith(expect.any(Function), REENTRY_LOOK_MS);
    await r.tick();
    expect(r.shown()).toMatchObject({ open: true, savedAt: undefined });
    r.reentry.shrink();
    answer(LOOK);
    await settle();
    expect(r.shown()).toMatchObject({ open: false, savedAt: START - 6 * DAY });
  });

  it("goes when a late look names another id that was played within the days", async () => {
    const sessions = [session(620, START - 5 * DAY), session(621, START - DAY)];
    const r = reentryOver({ history: { sessions } });
    let answer: (look: typeof LOOK) => void = () => undefined;
    r.saves.sessionStart.mockReturnValueOnce(new Promise((done) => (answer = done)));
    await r.engine.run(GAME);
    await r.tick();
    expect(r.shown()?.open).toBe(true);
    answer(LOOK);
    await settle();
    expect(r.shown()).toBeNull();
    expect(r.timers.size).toBe(0);
  });

  it("does not wait for achievements that never come", async () => {
    const r = reentryOver({ values: { reentryBar: true } });
    r.achievements.read.mockReturnValueOnce(new Promise(() => undefined));
    await r.engine.run(GAME);
    expect(r.shown()).toMatchObject({ open: true, achievements: undefined });
  });

  it("drops what it was finding for a session that ended meanwhile", async () => {
    const r = reentryOver({ values: { reentryBar: true } });
    let answer: (game: GameAchievements) => void = () => undefined;
    r.achievements.read.mockReturnValueOnce(new Promise((done) => (answer = done)));
    await r.engine.run(GAME);
    await r.engine.run(null);
    answer(GAME_ACHIEVEMENTS);
    await settle();
    expect(r.shown()).toBeNull();
  });

  it("offers nothing to reopen without a return", async () => {
    const r = reentryOver({ history: {} });
    await r.engine.run(GAME);
    r.reentry.reopen();
    expect(r.shown()).toBeNull();
  });

  it("follows nothing once stopped", async () => {
    const r = reentryOver();
    await r.engine.run(GAME);
    r.stop();
    expect(r.shown()).toBeNull();
    expect(r.timers.size).toBe(0);
    await r.engine.run({ ...GAME, start: START + DAY });
    expect(r.shown()).toBeNull();
  });
});
