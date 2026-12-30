import { describe, expect, it } from "vitest";
import {
  checkImport,
  type ImportCheck,
  type ImportChoices,
  type ImportDone,
  type ImportRoom,
  roomFor,
  storeImport,
} from "../../src/importers/index";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { T0 } from "../../src/testing/time";
import { engineWith, file, imported, play, reading } from "./kit";

const gamesFrom = (app: number) =>
  Array.from({ length: 30 }, (_, i) => ({ key: `g${i}`, title: `Game ${i}`, app: app + i }));

/** Sessions of thirty games spread over about two years, the newest first. */
const years = (count: number, app = 50) =>
  file(
    Array.from({ length: count }, (_, i) =>
      play(`s${i}`, 5 + (i * 700 * 24) / count, { game: `g${(i * 7) % 30}`, minutes: 10 }),
    ),
    { games: gamesFrom(app) },
  );

describe("a file with more play than the history has room for", () => {
  it("is refused before anything is stored, with how much of it fits", async () => {
    const { engine, kv } = await engineWith();
    const before = JSON.stringify(kv.dump());
    const read = await reading(years(9000));
    expect(await checkImport(engine, read)).toBe("too-large");
    const room = (await roomFor(engine, read)) as ImportRoom;
    expect(room.sessions).toBeGreaterThan(1000);
    expect(room.sessions).toBeLessThan(9000);
    expect(JSON.stringify(kv.dump())).toBe(before);
  });

  it("goes in from the date that fits, the rest told with its time", async () => {
    const { engine } = await engineWith();
    const read = await reading(years(9000));
    const { since, sessions } = (await roomFor(engine, read)) as ImportRoom;
    const check = (await checkImport(engine, read, { since: since ?? 0 })) as ImportCheck;
    expect(check.sessions).toEqual({ added: sessions, existing: 0, doubtful: 0 });
    const left = 9000 - sessions;
    expect(check.stayedOut).toEqual([
      { reason: "before-since", count: left, activeMs: left * 10 * MINUTE },
    ]);
    expect(check.time).toMatchObject({ added: sessions * 10 * MINUTE, out: left * 10 * MINUTE });
    const done = (await storeImport(engine, check)) as ImportDone;
    expect(done.report.sessions).toBe(sessions);
  });

  it("has no room at all in a history that is full", async () => {
    const { engine } = await engineWith();
    const read = await reading(years(9000));
    const { since } = (await roomFor(engine, read)) as ImportRoom;
    await storeImport(
      engine,
      (await checkImport(engine, read, { since: since ?? 0 })) as ImportCheck,
    );
    const more = years(9000, 500).replaceAll('"id":"s', '"id":"t');
    const room = (await roomFor(engine, await reading(more))) as ImportRoom;
    expect(room.sessions).toBeLessThan(600);
  });

  it("fits whole when there is room, or has nothing to fit", async () => {
    const { engine } = await engineWith();
    const all = await roomFor(engine, await reading(years(40)));
    expect(all).toMatchObject({ sessions: 40 });
    expect(await roomFor(engine, await reading(file([])))).toEqual({ since: null, sessions: 0 });
  });
});

describe("play from before the date the user chose", () => {
  const checked = async (choices: ImportChoices) => {
    const { engine } = await engineWith();
    await imported(engine, file([play("a", 200)]));
    const plays = [play("a", 200), play("b", 150), play("c", 20), play("old", 24 * 800)];
    return (await checkImport(engine, await reading(file(plays)), choices)) as ImportCheck;
  };

  it("stays out, and what is here already is still told so", async () => {
    const check = await checked({ since: T0 - 3 * DAY });
    expect(check.sessions).toEqual({ added: 1, existing: 1, doubtful: 0 });
    expect(check.stayedOut).toEqual([
      { reason: "too-old", count: 1, activeMs: 50 * MINUTE },
      { reason: "before-since", count: 1, activeMs: 50 * MINUTE },
    ]);
    const [{ fileMs, time }] = check.games;
    expect(time.added + time.existing + time.doubtful + time.out).toBe(fileMs);
  });

  it("goes in when the date is before it", async () => {
    expect((await checked({ since: T0 - 151 * HOUR })).sessions.added).toBe(2);
  });
});

describe("a long check", () => {
  it("lets the page go on between its parts", async () => {
    const { engine } = await engineWith({ retentionDays: 1000 });
    const read = await reading(years(8000));
    let ran = 0;
    const timer = setInterval(() => ran++, 0);
    expect(await checkImport(engine, read)).toMatchObject({ sessions: { added: 8000 } });
    clearInterval(timer);
    expect(ran).toBeGreaterThan(1);
  });
});

describe("whether an import can be undone", () => {
  it("is told before it is stored", async () => {
    const read = await reading(file([play("a", 20)]));
    const { engine } = await engineWith();
    const { engine: bare } = await engineWith({ restorePoints: null });
    expect(await checkImport(engine, read)).toMatchObject({ canUndo: true });
    expect(await checkImport(bare, read)).toMatchObject({ canUndo: false });
  });
});
