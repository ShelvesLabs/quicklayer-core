import { describe, expect, it } from "vitest";
import type { ExportFile } from "../../src/history/import";
import type { NoteRecord } from "../../src/history/notes";
import type { DailyAggregate } from "../../src/history/records";
import { notesFit, notesMoved, since, withoutTwice } from "../../src/history/twice";
import type { Session } from "../../src/sessions/sessions";

const OWN = "a".repeat(32);
const OTHER = "b".repeat(32);

/** A session from one minute to another, of the other edition unless it is this one's. */
const session = (id: string, from: number, to: number, more: Partial<Session> = {}) =>
  ({
    id,
    appId: 1,
    start: from * 60_000,
    end: to * 60_000,
    activeMs: (to - from) * 60_000,
    endReason: "stop",
    ...more,
  }) as Session;

const coming = (...sessions: Session[]): ExportFile => ({
  sessions: sessions.map((s) => ({ session: s })),
  daily: [],
  malformed: 0,
});

function met(file: ExportFile, sessions: Session[], open: Session[] = []) {
  const found = withoutTwice(file, { sessions, open, device: OWN });
  return [found.file.sessions.map((s) => s.session.id), found.giving];
}

describe("the same play recorded by two editions", () => {
  const whole = session(`${OTHER}/1`, 0, 60);

  const giving = (...ids: string[]) => [{ from: ids.map((id) => `${OWN}/${id}`), to: [whole.id] }];

  it("keeps the fuller record", () => {
    expect(met(coming(whole), [session("5", 0, 30)])).toEqual([[whole.id], giving("5")]);
    expect(met(coming(whole), [session("5", 0, 61)])).toEqual([[], []]);
    expect(met(coming(whole), [session("5", 0, 20), session("6", 30, 60)])).toEqual([
      [whole.id],
      giving("5", "6"),
    ]);
  });

  it("keeps the same one of two alike on both sides", () => {
    const mine = session(`${OWN}/5`, 0, 60);
    const here = withoutTwice(coming(whole), { sessions: [mine], open: [], device: OWN });
    const there = withoutTwice(coming(mine), { sessions: [whole], open: [], device: OTHER });
    expect([here.giving.length, there.giving.length].sort()).toEqual([0, 1]);
  });

  it("keeps the one whose time the user set, and both when set on each side", () => {
    const corrected = { at: 1, observedMs: 1, uncertainMs: 0 };
    const set = session("5", 0, 30, { corrected });
    expect(met(coming(whole), [set])).toEqual([[], []]);
    const theirs = { ...coming(whole), sessions: [{ session: whole, correctedMs: 5 }] };
    expect(met(theirs, [set])).toEqual([[], []]);
    expect(met(theirs, [session("5", 0, 90)])).toEqual([[whole.id], giving("5")]);
    expect(met(theirs, [session("5", -30, 50)])).toEqual([[whole.id], giving("5")]);
  });

  it("writes a session's note on the one that stays, unless that one has its own", () => {
    const note = (of: string, text: string) =>
      ({ kind: "session-note", session: of, text, at: 1 }) as NoteRecord;
    const [place] = giving("5", "6");
    const five = note(`${OWN}/5`, "boss");
    expect([
      notesFit(place, []),
      notesFit(place, [five]),
      notesFit(place, [five, note(`${OWN}/6`, "end")]),
      notesFit(place, [five], [note(whole.id, "theirs")]),
    ]).toEqual([true, true, false, false]);
    expect(notesMoved([five, note(`${OWN}/9`, "x")], [place])).toEqual([
      note(whole.id, "boss"),
      note(`${OWN}/9`, "x"),
    ]);
  });

  it("takes apart what is not the same play", () => {
    const others = [
      session("5", 59, 90),
      session("6", 0, 60, { appId: 2 }),
      session("7", 0, 60, { origin: "other" }),
      session(`${OTHER}/1`, 0, 50, { device: OTHER }),
    ];
    expect(met(coming(whole), others)).toEqual([[whole.id], []]);
  });

  it("brings only the minutes of a session that the ones here do not tell of", () => {
    const left = (...here: Session[]) =>
      withoutTwice(coming(whole), { sessions: here, open: [], device: OWN }).file.sessions.map(
        ({ session: s }) => [s.start / 60_000, s.end / 60_000, s.activeMs / 60_000],
      );
    expect(left(session("5", 50, 90))).toEqual([[0, 50, 50]]);
    expect(left(session("5", -60, 20))).toEqual([[20, 60, 40]]);
    expect(left(session("5", -60, 20), session("6", 50, 90))).toEqual([[20, 50, 30]]);
    expect(left(session("5", -60, 30), session("6", 30, 90))).toEqual([]);
    const corrected = { at: 1, observedMs: 1, uncertainMs: 0 };
    const set = { session: whole, correctedMs: 5 };
    const held = { sessions: [session("5", 50, 90, { corrected })], open: [], device: OWN };
    const found = withoutTwice({ ...coming(), sessions: [set] }, held);
    expect(found.file.sessions).toEqual([set]);
  });

  it("leaves out what is from before an instant", () => {
    const after = session(`${OTHER}/2`, 70, 80);
    const daily = [{ start: 1 }, { start: 5_000_000 }] as DailyAggregate[];
    const left = since({ ...coming(whole, after), daily }, 60 * 60_000);
    expect(left.sessions.map((s) => s.session.id)).toEqual([after.id]);
    const over = { session: whole, correctedMs: 30 * 60_000 };
    const [rest] = since({ ...coming(), sessions: [over] }, 40 * 60_000).sessions;
    expect([rest.session.start, rest.session.end, rest.correctedMs]).toEqual([
      40 * 60_000,
      60 * 60_000,
      10 * 60_000,
    ]);
    expect([rest.session.activeMs, rest.session.flags]).toEqual([
      20 * 60_000,
      { startUncertain: true },
    ]);
    expect(left.daily).toHaveLength(1);
    expect([left.earlier, left.notes]).toEqual([undefined, undefined]);
  });
});
