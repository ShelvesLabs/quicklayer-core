/** Built-in synthetic scenarios (fictional games). Used by tests and previews. */
import { DAY, HOUR, MINUTE } from "../shared/time";
import type { Scenario, ScriptedEvent } from "./synthetic";

interface Game {
  readonly appId: number;
  readonly name: string;
}

/** Fictional games, with their app ids, for scenarios and tests. */
export const GAMES = {
  starfall: { appId: 910001, name: "Starfall Tactics" },
  moss: { appId: 910002, name: "Moss Valley" },
  courier: { appId: 910003, name: "Night Courier" },
  raceway: { appId: 910004, name: "Pocket Raceway" },
  lantern: { appId: 910005, name: "Hollow Lantern" },
  farm: { appId: 910006, name: "Sunpatch Farm" },
  // A shortcut added to the library by hand: its id is above 2^31, as the client gives them.
  garden: { appId: 4241608999, name: "Pixel Garden" },
} as const satisfies Record<string, Game>;

/** The signals of one play: a start, the first input, and a stop `minutes` later. */
export function play(game: Game, startOffsetMs: number, minutes: number): ScriptedEvent[] {
  return [
    { offsetMs: startOffsetMs, signal: { kind: "app.start", appId: game.appId, name: game.name } },
    { offsetMs: startOffsetMs + 1, signal: { kind: "idle", state: "active" } },
    { offsetMs: startOffsetMs + minutes * MINUTE, signal: { kind: "app.stop", appId: game.appId } },
  ];
}

/** Session start `daysAgo` days before `now`, offset by `hour` from noon: the hour of the day when
 *  `now` is noon (the scenarios' clock), in the timezone `now` is read in. */
function at(daysAgo: number, hour: number, now = 0): number {
  return now - daysAgo * DAY + (hour - 12) * HOUR;
}

/** Built lazily behind a pure call, so a bundle that never reads the scenarios drops them (the release bundle). */
function buildScenarios(): Readonly<Record<string, Scenario>> {
  const weekOfPlay: Scenario = {
    id: "week-of-play",
    description:
      "A varied week: two regular games, one long weekend session, a stale game, an accidental launch, and a game running now.",
    history: [
      [
        ...play(GAMES.lantern, at(25, 18), 45),
        ...play(GAMES.moss, at(9, 19), 40),
        ...play(GAMES.starfall, at(6, 20), 70),
        ...play(GAMES.courier, at(5, 14), 190),
        ...play(GAMES.starfall, at(4, 21), 55),
      ],
      [...play(GAMES.moss, at(3, 22), 35), ...play(GAMES.starfall, at(2, 20), 80)],
      [
        ...play(GAMES.raceway, at(1, 13), 3),
        ...play(GAMES.starfall, at(1, 21), 50),
        ...play(GAMES.moss, at(1, 23), 30),
      ],
    ],
    live: [
      {
        offsetMs: -42 * MINUTE,
        signal: { kind: "app.start", appId: GAMES.farm.appId, name: GAMES.farm.name },
      },
      { offsetMs: -42 * MINUTE + 1, signal: { kind: "idle", state: "active" } },
    ],
  };

  const thinEvidence: Scenario = {
    id: "thin-evidence",
    description: "Only a short session and an accidental launch: the cards stay quiet.",
    history: [[...play(GAMES.courier, at(3, 20), 6), ...play(GAMES.raceway, at(2, 20), 3)]],
    live: [],
  };

  const firstRun: Scenario = {
    id: "first-run",
    description: "Nothing captured yet.",
    history: [],
    live: [],
  };

  function checkpoints(fromMs: number, toMs: number, everyMs: number): ScriptedEvent[] {
    const out: ScriptedEvent[] = [];
    for (let t = fromMs + everyMs; t <= toMs; t += everyMs)
      out.push({ offsetMs: t, signal: { kind: "checkpoint" } });
    return out;
  }

  const crashRecovery: Scenario = {
    id: "crash-recovery",
    description:
      "The edition stopped without a clean end while a game ran; on restart the game is still running.",
    history: [
      [...play(GAMES.starfall, at(2, 20), 60), ...play(GAMES.starfall, at(1, 20), 45)],
      [
        {
          offsetMs: -50 * MINUTE,
          signal: { kind: "app.start", appId: GAMES.courier.appId, name: GAMES.courier.name },
        },
        { offsetMs: -50 * MINUTE + 1, signal: { kind: "idle", state: "active" } },
        ...checkpoints(-50 * MINUTE, -6 * MINUTE, 5 * MINUTE),
      ],
    ],
    live: [
      {
        offsetMs: 0,
        signal: {
          kind: "app.start",
          appId: GAMES.courier.appId,
          name: GAMES.courier.name,
          snapshot: true,
        },
      },
    ],
  };

  const sleepResume: Scenario = {
    id: "sleep-resume",
    description: "Short sleeps inside sessions and one overnight sleep that splits a session.",
    history: [
      [
        {
          offsetMs: at(2, 20),
          signal: { kind: "app.start", appId: GAMES.moss.appId, name: GAMES.moss.name },
        },
        { offsetMs: at(2, 20) + 30 * MINUTE, signal: { kind: "suspend" } },
        {
          offsetMs: at(2, 20) + 40 * MINUTE,
          monoOffsetMs: at(2, 20) + 30 * MINUTE + 1000,
          signal: { kind: "resume" },
        },
        {
          offsetMs: at(2, 20) + 90 * MINUTE,
          monoOffsetMs: at(2, 20) + 80 * MINUTE + 1000,
          signal: { kind: "suspend" },
        },
        {
          offsetMs: at(1, 8),
          monoOffsetMs: at(2, 20) + 80 * MINUTE + 2000,
          signal: { kind: "resume" },
        },
        {
          offsetMs: at(1, 8) + 45 * MINUTE,
          monoOffsetMs: at(2, 20) + 125 * MINUTE + 2000,
          signal: { kind: "app.stop", appId: GAMES.moss.appId },
        },
      ],
    ],
    live: [],
  };

  const busyMonth: Scenario = {
    id: "busy-month",
    description:
      "A busy month: five games played on several days, the last three this week, and a sixth running now: a card for every place of the grid of six.",
    history: [
      [
        ...play(GAMES.lantern, at(20, 19), 50),
        ...play(GAMES.courier, at(16, 14), 120),
        ...play(GAMES.moss, at(12, 20), 40),
        ...play(GAMES.starfall, at(10, 21), 60),
        ...play(GAMES.raceway, at(9, 18), 25),
      ],
      [
        ...play(GAMES.courier, at(5, 14), 150),
        ...play(GAMES.moss, at(5, 19), 45),
        ...play(GAMES.starfall, at(5, 21), 70),
        ...play(GAMES.raceway, at(4, 13), 20),
        ...play(GAMES.lantern, at(4, 21), 40),
        ...play(GAMES.raceway, at(3, 13), 30),
        ...play(GAMES.starfall, at(3, 21), 55),
        ...play(GAMES.moss, at(3, 23), 35),
      ],
      [
        ...play(GAMES.raceway, at(2, 12), 25),
        ...play(GAMES.courier, at(2, 15), 90),
        ...play(GAMES.lantern, at(2, 20), 50),
        ...play(GAMES.lantern, at(1, 19), 40),
        ...play(GAMES.starfall, at(1, 21), 50),
        ...play(GAMES.moss, at(1, 23), 30),
      ],
    ],
    live: [
      {
        offsetMs: -25 * MINUTE,
        signal: { kind: "app.start", appId: GAMES.farm.appId, name: GAMES.farm.name },
      },
      { offsetMs: -25 * MINUTE + 1, signal: { kind: "idle", state: "active" } },
    ],
  };

  const battery = (offsetMs: number, level: number, charging: boolean): ScriptedEvent => ({
    offsetMs,
    signal: { kind: "battery", level, charging },
  });
  const start = (game: Game, offsetMs: number): ScriptedEvent => ({
    offsetMs,
    signal: { kind: "app.start", appId: game.appId, name: game.name },
  });
  const sleptAt = at(2, 20) + 30 * MINUTE;
  const onTheGo: Scenario = {
    id: "on-the-go",
    description:
      "A shortcut played on battery, a store game played while charging, a sleep whose resume was lost and a start delivered twice.",
    history: [
      [
        start(GAMES.courier, at(2, 20)),
        { offsetMs: at(2, 20) + 1, signal: { kind: "idle", state: "active" } },
        { offsetMs: sleptAt, signal: { kind: "suspend" } },
        // The device slept twenty minutes; the resume never arrived, the input after it did.
        {
          offsetMs: sleptAt + 20 * MINUTE,
          monoOffsetMs: sleptAt + 1000,
          signal: { kind: "idle", state: "active" },
        },
        {
          offsetMs: sleptAt + 50 * MINUTE,
          monoOffsetMs: sleptAt + 30 * MINUTE + 1000,
          signal: { kind: "app.stop", appId: GAMES.courier.appId },
        },
      ],
      [
        start(GAMES.garden, at(1, 19)),
        { offsetMs: at(1, 19) + 1, signal: { kind: "idle", state: "active" } },
        battery(at(1, 19) + 2, 80, false),
        battery(at(1, 19) + 25 * MINUTE, 70, false),
        battery(at(1, 19) + 50 * MINUTE - 1, 62, false),
        ...play(GAMES.garden, at(1, 19), 50).slice(2),
        start(GAMES.moss, at(1, 21)),
        start(GAMES.moss, at(1, 21)),
        { offsetMs: at(1, 21) + 1, signal: { kind: "idle", state: "active" } },
        battery(at(1, 21) + 2, 40, true),
        battery(at(1, 21) + 45 * MINUTE - 1, 58, true),
        ...play(GAMES.moss, at(1, 21), 45).slice(2),
      ],
    ],
    live: [],
  };

  return {
    [weekOfPlay.id]: weekOfPlay,
    [thinEvidence.id]: thinEvidence,
    [firstRun.id]: firstRun,
    [crashRecovery.id]: crashRecovery,
    [sleepResume.id]: sleepResume,
    [busyMonth.id]: busyMonth,
    [onTheGo.id]: onTheGo,
  };
}

/** Ready-made histories and live runs, by id. */
export const SCENARIOS: Readonly<Record<string, Scenario>> = /* @__PURE__ */ buildScenarios();
