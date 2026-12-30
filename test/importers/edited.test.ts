import { describe, expect, it } from "vitest";
import type { Engine } from "../../src/engine/engine";
import {
  checkImport,
  type ImportCheck,
  type ImportChoices,
  type ImportDone,
  storeImport,
} from "../../src/importers/index";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { T0 } from "../../src/testing/time";
import { engineWith, file, imported, type Play, play, reading } from "./kit";

const checked = async (engine: Engine, text: string, choices?: ImportChoices) =>
  (await checkImport(engine, await reading(text), choices)) as ImportCheck;

/** The hours the history holds, whole sessions and daily totals alike. */
function heldMinutes(engine: Engine): number {
  const { sessions = [], daily = [] } = engine.historyView()?.view ?? {};
  return [...sessions, ...daily].reduce((sum, r) => sum + r.activeMs, 0) / MINUTE;
}

const at = (hoursAgo: number, minutes: number) => ({
  start: T0 - hoursAgo * HOUR,
  end: T0 - hoursAgo * HOUR + minutes * MINUTE,
  activeMs: minutes * MINUTE,
});

const outcomes = (check: ImportCheck) =>
  check.edited.map((pair) => pair.there.map((each) => [each.key, each.outcome]));

const noteOf = (check: ImportCheck, code: string) => check.notes.find((note) => note.code === code);

const two = [play("a", 40), play("b", 20)];

describe("a session edited in the source", () => {
  it("is in doubt beside the one here, and adds nothing", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(two));
    const edited = file([two[0], play("b2", 15, { minutes: 40 })]);
    const check = await checked(engine, edited);
    expect(check.sessions).toEqual({ added: 0, existing: 1, doubtful: 1 });
    expect(check.games[0].time).toMatchObject({ added: 0, doubtful: 40 * MINUTE });
    expect(check).toMatchObject({ adds: false, whyNot: "all-out" });
    const [held] = engine.historyView()?.view.sessions.slice(-1) ?? [];
    expect(check.edited).toEqual([
      {
        here: { appId: 1, name: "Moss Valley", id: held.id, sessions: 1, ...at(20, 50) },
        there: [{ key: "id:b2", outcome: "doubtful", ...at(15, 40) }],
      },
    ]);
    const done = (await storeImport(engine, check)) as ImportDone;
    expect(done.stayedOut).toEqual([{ reason: "doubtful", count: 1 }]);
    expect(heldMinutes(engine)).toBe(100);
  });

  it("goes in beside the one here once the user brings it, and only once", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(two));
    const edited = file([two[0], play("b2", 15, { minutes: 40 })]);
    const check = await checked(engine, edited, { withEdited: ["id:b2"] });
    expect(check.sessions).toEqual({ added: 1, existing: 1, doubtful: 0 });
    expect(outcomes(check)).toEqual([[["id:b2", "added"]]]);
    await storeImport(engine, check);
    expect(heldMinutes(engine)).toBe(140);
    const again = await checked(engine, edited);
    expect(again.sessions).toEqual({ added: 0, existing: 2, doubtful: 0 });
    expect(again.edited).toEqual([]);
  });

  it("is in doubt in both parts when it came back as two", async () => {
    const { engine } = await engineWith();
    await imported(engine, file([play("a", 20, { minutes: 60 })], { written: T0 - 18 * HOUR }));
    const parts = [play("a1", 17, { minutes: 60 }), play("a2", 16, { minutes: 30 })];
    const check = await checked(engine, file(parts, { written: T0 }));
    expect(outcomes(check)).toEqual([
      [
        ["id:a1", "doubtful"],
        ["id:a2", "doubtful"],
      ],
    ]);
    await storeImport(engine, check);
    expect(heldMinutes(engine)).toBe(60);
  });

  it("is in doubt however far back it moved", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(two));
    const check = await checked(engine, file([two[0], play("b2", 24 * 9)], { written: T0 }));
    expect(check.sessions).toEqual({ added: 0, existing: 1, doubtful: 1 });
  });

  it("is shown beside the one it crosses, and stays out whatever the user says", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(two));
    const edited = file([two[0], play("b2", 20, { minutes: 40 })]);
    const check = await checked(engine, edited, { withEdited: ["id:b2"] });
    expect(outcomes(check)).toEqual([[["id:b2", "crossing"]]]);
    expect(check.sessions).toEqual({ added: 0, existing: 1, doubtful: 1 });
  });

  it("is in doubt also after the one here became part of a day's total", async () => {
    const { engine } = await engineWith();
    const old = [play("a", 24 * 50), play("b", 24 * 45, { minutes: 60 })];
    await imported(engine, file(old));
    expect(engine.historyView()?.view.sessions).toEqual([]);
    const check = await checked(engine, file([old[0], play("b2", 24 * 45 - 6)], { written: T0 }));
    expect(check.sessions).toEqual({ added: 0, existing: 1, doubtful: 1 });
    expect(check.edited).toMatchObject([{ here: { sessions: 1, ...at(24 * 45, 60) } }]);
    expect(check.edited[0].here).not.toHaveProperty("id");
    await storeImport(engine, check);
    expect(heldMinutes(engine)).toBe(110);
  });
});

describe("a session moved past all the play brought before", () => {
  const moved = (minutes: number) =>
    file([play("a", 200), play("b2", 20, { minutes })], { written: T0 });

  it("is in doubt while it lasts the same to the second", async () => {
    const { engine } = await engineWith();
    await imported(engine, file([play("a", 200), play("b", 100, { minutes: 47 })]));
    const check = await checked(engine, moved(47));
    expect(outcomes(check)).toEqual([[["id:b2", "doubtful"]]]);
  });

  it("goes in with another length, beside the note of what is gone", async () => {
    const { engine } = await engineWith();
    await imported(engine, file([play("a", 200), play("b", 100, { minutes: 47 })]));
    const check = await checked(engine, moved(35));
    expect(check.sessions).toEqual({ added: 1, existing: 1, doubtful: 0 });
    expect(noteOf(check, "gone-there")).toMatchObject({ count: 1, activeMs: 47 * MINUTE });
  });
});

describe("a session deleted there after only the newest play was brought", () => {
  it("puts in doubt no more than what is near it", async () => {
    const { engine } = await engineWith();
    const all = Array.from({ length: 60 }, (_, i) => play(`s${i}`, 5 + i * 12));
    await imported(engine, file(all.slice(0, 20)));
    const check = await checked(
      engine,
      file(
        all.filter((_, i) => i !== 4),
        { written: T0 },
      ),
    );
    expect(check.sessions).toEqual({ added: 40, existing: 19, doubtful: 0 });
  });
});

describe("a file that does not say whose it is", () => {
  const whole = file([play("a", 40, { minutes: 60 })], { written: T0 });
  const nobodys = (hoursAgo: number, id = "a2") =>
    file([play(id, hoursAgo, { minutes: 70 })], { written: T0, owner: undefined });

  it("is compared with what any account brought", async () => {
    const { engine } = await engineWith();
    await imported(engine, whole);
    const check = await checked(engine, nobodys(35));
    expect(check.sessions).toEqual({ added: 0, existing: 0, doubtful: 1 });
    expect(noteOf(check, "gone-there")).toMatchObject({ count: 1 });
    await storeImport(engine, check);
    expect(heldMinutes(engine)).toBe(60);
  });

  it("is what a later file with an account is compared with", async () => {
    const { engine } = await engineWith();
    await imported(engine, nobodys(35));
    const check = await checked(engine, whole);
    expect(check.sessions).toEqual({ added: 0, existing: 0, doubtful: 1 });
    expect(noteOf(check, "gone-there")).toMatchObject({ count: 1 });
  });

  const elsewhere = [play("z", 90, { game: "road" })];

  it("tells what is gone where part of the play here came with no account", async () => {
    const { engine } = await engineWith();
    await imported(engine, whole);
    await imported(engine, file(elsewhere, { written: T0, owner: undefined }));
    expect(noteOf(await checked(engine, nobodys(35)), "gone-there")).toMatchObject({ count: 2 });
  });

  it("tells of nothing gone where the play here is of several accounts", async () => {
    const { engine } = await engineWith();
    await imported(engine, whole);
    const account = async () => "b".repeat(32);
    const others = await reading(file(elsewhere, { written: T0 }), { account });
    await storeImport(engine, (await checkImport(engine, others)) as ImportCheck);
    expect(noteOf(await checked(engine, nobodys(35)), "gone-there")).toBeUndefined();
  });
});

describe("a day's total whose session came back as two", () => {
  const whole = [play("a", 24 * 45, { minutes: 90 })];
  const parts = [play("a1", 24 * 45 + 2, { minutes: 60 }), play("a2", 24 * 45, { minutes: 60 })];

  it("leaves in doubt the part outside its hours", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(whole));
    const check = await checked(engine, file(parts, { written: T0 }));
    expect(check.sessions).toEqual({ added: 0, existing: 1, doubtful: 1 });
    expect(check.edited).toMatchObject([{ here: { sessions: 1, activeMs: 30 * MINUTE } }]);
    await storeImport(engine, check);
    expect(heldMinutes(engine)).toBe(90);
  });

  it("is still whole for a session cut to the longest the history keeps", async () => {
    const { engine } = await engineWith();
    const long = file([play("a", 24 * 45, { minutes: 15 * 60 }), play("b", 24 * 40)]);
    await imported(engine, long);
    expect(noteOf(await checked(engine, long), "gone-there")).toBeUndefined();
  });
});

describe("play that is not an edit", () => {
  it("goes in for a game the source still has whole", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(two));
    const other = play("c", 18, { game: "road" });
    const check = await checked(engine, file([two[0], other], { written: T0 }));
    expect(check.sessions).toEqual({ added: 1, existing: 1, doubtful: 0 });
    expect(check.edited).toEqual([]);
  });

  it("goes in when it is later than the play brought before and far from what is gone", async () => {
    const { engine } = await engineWith();
    await imported(engine, file([play("a", 200), play("b", 100)]));
    const check = await checked(
      engine,
      file([play("b", 100), play("c", 20, { minutes: 30 })], { written: T0 }),
    );
    expect(check.sessions).toEqual({ added: 1, existing: 1, doubtful: 0 });
    expect(noteOf(check, "gone-there")).toMatchObject({ count: 1, activeMs: 50 * MINUTE });
  });

  it("stays too old or ahead of now, as the history says", async () => {
    const { engine } = await engineWith();
    await imported(engine, file(two));
    const check = await checked(engine, file([play("old", 24 * 800), two[0], play("x", -2)]));
    expect(check.sessions).toEqual({ added: 0, existing: 1, doubtful: 0 });
    expect(check.stayedOut.map((out) => out.reason)).toEqual(["future", "too-old"]);
  });
});

describe("one file read in two time zones", () => {
  const clock = (day: string, hour: string): Play => ({
    game: "moss",
    clock: `2026-${day}T${hour}:00:00`,
    minutes: 45,
  });
  const recent = [clock("10-03", "09"), clock("10-03", "15"), clock("10-05", "21")];
  const old = [clock("07-03", "09"), clock("07-03", "15"), clock("07-05", "21")];

  it.each([
    ["America/Recife", "America/Los_Angeles", recent],
    ["America/Recife", "Asia/Tokyo", recent],
    ["Pacific/Kiritimati", "Pacific/Pago_Pago", recent],
    ["America/Recife", "Asia/Tokyo", old],
    ["America/Recife", "America/Noronha", old],
  ])("adds nothing the second time: %s, then %s", async (first, second, plays) => {
    const { engine } = await engineWith();
    const text = file(plays, { written: T0 });
    const inZone = async (timeZone: string) =>
      (await checkImport(engine, await reading(text, { timeZone }))) as ImportCheck;
    const keepTimeZone = async () => true;
    await storeImport(engine, await inZone(first), { keepTimeZone });
    expect(heldMinutes(engine)).toBe(135);
    const again = await inZone(second);
    expect(again.sessions.added).toBe(0);
    await storeImport(engine, again, { keepTimeZone });
    expect(heldMinutes(engine)).toBe(135);
  });
});

describe("a file made just after its last session, read in the wrong time zone first", () => {
  const text = (owner?: string) =>
    file([{ game: "moss", clock: "2026-10-05T10:00:00", minutes: 60 }], {
      written: Date.parse("2026-10-05T14:01:00Z"),
      owner,
    });
  const inZone = async (engine: Engine, timeZone: string, owner?: string) =>
    (await checkImport(engine, await reading(text(owner), { timeZone }))) as ImportCheck;
  const keepTimeZone = async () => true;

  it.each([
    ["America/Los_Angeles", "America/Recife", "1001", "1001"],
    ["America/Los_Angeles", "America/Recife", "1001", undefined],
    ["Asia/Tokyo", "America/Recife", undefined, "1001"],
  ])("goes in once: %s, then %s", async (first, second, before, after) => {
    const { engine } = await engineWith();
    await storeImport(engine, await inZone(engine, first, before), { keepTimeZone });
    const again = await inZone(engine, second, after);
    expect(again.sessions).toEqual({ added: 0, existing: 0, doubtful: 1 });
    expect(noteOf(again, "older-file")).toBeUndefined();
    await storeImport(engine, again, { keepTimeZone });
    expect(heldMinutes(engine)).toBe(60);
  });
});

describe("a file older than the one before it", () => {
  const newer = file([two[0], play("b2", 15, { minutes: 40 }), play("c", 5)], { written: T0 });
  const older = file([...two, play("gone", 90)], { written: T0 - 12 * HOUR });

  it("is told, and brings back in doubt what was edited since", async () => {
    const { engine } = await engineWith();
    await imported(engine, newer);
    const check = await checked(engine, older);
    expect(noteOf(check, "older-file")).toEqual({ code: "older-file", count: 1 });
    expect(outcomes(check)[0]).toContainEqual(["id:b", "doubtful"]);
  });

  it("is not told where nothing here is later than it", async () => {
    const { engine } = await engineWith();
    await imported(engine, older);
    expect(noteOf(await checked(engine, older), "older-file")).toBeUndefined();
    expect(noteOf(await checked(engine, newer), "older-file")).toBeUndefined();
  });

  it("counts the sessions of the days kept as one total", async () => {
    const { engine } = await engineWith();
    await imported(engine, file([play("a", 24 * 50), play("b", 24 * 50 - 3)]));
    const check = await checked(engine, file([], { written: T0 - 60 * DAY }));
    expect(noteOf(check, "older-file")).toEqual({ code: "older-file", count: 2 });
  });
});
