import { describe, expect, it } from "vitest";
import { fullId } from "../../src/history/ids";
import {
  fullChange,
  inForce,
  isStanding,
  joinRevisions,
  type Revision,
  type SessionChange,
  unitsOf,
  withoutLooseUndos,
} from "../../src/history/revisions";
import type { Session } from "../../src/sessions/sessions";
import { HOUR, MINUTE } from "../../src/shared/time";
import { rng, SEEDS, T0 } from "../helpers";
import { ACCOUNT, HERE, month, OTHER, played, randomChange, THERE } from "./changes";

const START = T0 - 20 * HOUR;
const one = played("1@5", START);

let number = 0;
const revision = (change: SessionChange, over: Partial<Revision> = {}): Revision => {
  number += 1;
  return { ...change, id: `${HERE}/r${number}`, at: T0 + number, ...over } as Revision;
};

const read = (sessions: readonly Session[], revisions: readonly Revision[]) => {
  const units = unitsOf({ sessions, corrections: [], revisions }, HERE);
  const sorted = (list: Session[]) =>
    list.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  return {
    sessions: sorted(units.flatMap((unit) => unit.sessions)),
    excluded: sorted(units.flatMap((unit) => unit.excluded)),
  };
};

const id = (s: Session) => fullId(s.id, HERE);
const sum = (sessions: readonly Session[], read: (s: Session) => number) =>
  sessions.reduce((n, s) => n + read(s), 0);

describe("sessions as revised", () => {
  it("sets the hours and the time, what was observed beside them", () => {
    const start = START + 10 * MINUTE;
    const set = { kind: "times", session: id(one), start, activeMs: 20 * MINUTE } as const;
    const change = revision(set);
    const [s] = read([one], [change]).sessions;
    expect(s).toMatchObject({ id: one.id, start, end: one.end, activeMs: 20 * MINUTE });
    expect(s).toMatchObject({ idleMs: 10 * MINUTE, uncertainMs: 0, flags: {} });
    expect(s.corrected).toEqual({
      observedMs: one.activeMs,
      uncertainMs: one.uncertainMs,
      at: change.at,
    });
    expect(s.revised).toEqual([change.id]);
    const { start: _start, ...timeOnly } = set;
    expect(read([one], [revision(timeOnly)]).sessions[0]).toMatchObject({
      start: one.start,
      flags: one.flags,
      activeMs: 20 * MINUTE,
    });
  });

  it("adds a session set by hand, with no battery and nothing measured", () => {
    const add = revision({
      kind: "add",
      appId: 4,
      name: "Ember Rally",
      start: START,
      end: START + HOUR,
      activeMs: HOUR,
    });
    const [s] = read([], [add]).sessions;
    expect(s).toMatchObject({ appId: 4, name: "Ember Rally", activeMs: HOUR, flags: {} });
    expect(s.corrected).toEqual({ observedMs: 0, at: add.at });
    expect(s).not.toHaveProperty("battery");
    expect(fullId(s.id, HERE)).toBe(add.id);
  });

  it("takes sessions out, and brings one of them back by itself", () => {
    const two = played("2@6", START + 2 * HOUR);
    const out = revision({ kind: "exclude", sessions: [id(one), id(two)] });
    expect(read([one, two], [out])).toMatchObject({
      sessions: [],
      excluded: [{ id: one.id, revised: [out.id] }, { id: two.id }],
    });
    const back = revision({ kind: "include", sessions: [id(two)] });
    expect(read([one, two], [out, back]).sessions).toEqual([two]);
  });

  it("cuts a session in two that add up to it, with no battery", () => {
    const corrected = { ...one, corrected: { observedMs: 41 * MINUTE + 1, at: 1, uncertainMs: 3 } };
    const cut = one.start + 17 * MINUTE + 13;
    const pieces = read([corrected], [revision({ kind: "split", session: id(one), cut })]).sessions;
    expect(pieces.map((s) => [s.start, s.end])).toEqual([
      [one.start, cut],
      [cut, one.end],
    ]);
    for (const field of ["activeMs", "idleMs", "uncertainMs", "interruptions"] as const)
      expect(sum(pieces, (s) => s[field])).toBe(one[field]);
    expect(sum(pieces, (s) => s.corrected?.observedMs ?? 0)).toBe(41 * MINUTE + 1);
    for (const s of pieces) expect(s).not.toHaveProperty("battery");
    const past = revision({ kind: "split", session: id(one), cut: one.end });
    expect(read([one], [past]).sessions).toEqual([one]);
  });

  it("shares the time without input when cut, adds it when joined, drops it when set", () => {
    const quiet = { ...one, noInputMs: 30 * MINUTE };
    const later = played("1@9", START + 3 * HOUR, { noInputMs: 10 * MINUTE });
    const cut = one.start + 17 * MINUTE;
    const pieces = read([quiet], [revision({ kind: "split", session: id(one), cut })]).sessions;
    expect(sum(pieces, (s) => s.noInputMs ?? 0)).toBe(30 * MINUTE);
    const join = revision({ kind: "join", sessions: [id(one), id(later)] });
    expect(read([quiet, later], [join]).sessions[0]?.noInputMs).toBe(40 * MINUTE);
    const set = revision({ kind: "times", session: id(one), activeMs: 20 * MINUTE });
    expect(read([quiet], [set]).sessions[0]).not.toHaveProperty("noInputMs");
    const bare = read([one], [revision({ kind: "split", session: id(one), cut })]).sessions;
    for (const s of bare) expect(s).not.toHaveProperty("noInputMs");
  });

  it("joins sessions without the time between them, whatever order they are named in", () => {
    const later = played("1@9", START + 3 * HOUR, { endReason: "suspend", flags: {} });
    const join = revision({ kind: "join", sessions: [id(later), id(one)] });
    const [s, ...rest] = read([one, later], [join]).sessions;
    expect(rest).toEqual([]);
    expect(s).toMatchObject({ start: one.start, end: later.end, endReason: "suspend" });
    expect(s).toMatchObject({ activeMs: 100 * MINUTE, idleMs: 20 * MINUTE, flags: one.flags });
    expect(s).not.toHaveProperty("battery");
    expect(read([one], [join]).sessions).toEqual([one]);
    const set = revision({ kind: "times", session: id(one), activeMs: MINUTE });
    const after = revision({ kind: "join", sessions: [id(one), id(later)] });
    expect(read([one, later], [set, after]).sessions[0].corrected).toMatchObject({
      observedMs: 100 * MINUTE,
    });
  });

  it("gives a session to another game or account, and to none", () => {
    const game = revision({ kind: "move", sessions: [id(one)], appId: 7, name: "Tide Runner" });
    expect(read([one], [game]).sessions[0]).toMatchObject({
      appId: 7,
      name: "Tide Runner",
      account: ACCOUNT,
      battery: one.battery,
    });
    const account = revision({ kind: "move", sessions: [id(one)], account: OTHER });
    expect(read([one], [account]).sessions[0]).toMatchObject({ appId: 1, account: OTHER });
    const [none] = read(
      [one],
      [revision({ kind: "move", sessions: [id(one)], account: null })],
    ).sessions;
    expect(none).not.toHaveProperty("account");
    expect(none.name).toBe(one.name);
    const [unnamed] = read(
      [one],
      [revision({ kind: "move", sessions: [id(one)], appId: 8 })],
    ).sessions;
    expect(unnamed).not.toHaveProperty("name");
  });

  it("changes the pieces of a session of another device under that device", () => {
    const far = played(`${THERE}/1@5`, START, { device: THERE });
    const split = revision({ kind: "split", session: far.id, cut: START + 30 * MINUTE });
    const pieces = read([far], [split]).sessions;
    expect(pieces.map((s) => s.device)).toEqual([THERE, THERE]);
    for (const s of pieces) expect(s.id.startsWith(`${THERE}/r`)).toBe(true);
    const move = revision({ kind: "move", sessions: [pieces[1].id], appId: 7 });
    expect(read([far], [split, move]).sessions.map((s) => s.appId)).toEqual([1, 7]);
  });

  it("holds the later of two changes made apart", () => {
    const out = revision({ kind: "exclude", sessions: [id(one)] }, { at: T0 });
    const set = { kind: "times", session: id(one), activeMs: MINUTE } as const;
    const later = revision(set, { at: T0 + HOUR });
    const before = revision(set, { at: T0 - HOUR });
    expect(read([one], [out, later]).sessions).toMatchObject([{ activeMs: MINUTE }]);
    expect(read([one], [out, before]).sessions).toEqual([]);
  });

  it("takes an undo back too, and is not held by two that name each other", () => {
    const out = revision({ kind: "exclude", sessions: [id(one)] });
    const undo = revision({ kind: "undo", revision: out.id });
    const redo = revision({ kind: "undo", revision: undo.id });
    expect(inForce([out, undo])).toEqual([]);
    expect(inForce([redo, undo, out])).toEqual([out]);
    const knot = [
      { ...undo, revision: redo.id },
      { ...redo, revision: undo.id },
    ];
    expect(inForce([out, ...knot])).toEqual([out]);
  });

  it("holds the later number of two made at once on a device", () => {
    const out = revision({ kind: "exclude", sessions: [id(one)] }, { id: `${HERE}/r9`, at: T0 });
    const back = revision({ kind: "include", sessions: [id(one)] }, { id: `${HERE}/r10`, at: T0 });
    expect(joinRevisions([back], [out])).toEqual([out, back]);
    expect(read([one], [back, out])).toMatchObject({ sessions: [{ id: one.id }], excluded: [] });
  });

  it("tells what stands however many undos took each other back", () => {
    const out = revision({ kind: "exclude", sessions: [id(one)] });
    const undos: Revision[] = [];
    for (let last = out; undos.length < 20_000; last = undos[undos.length - 1])
      undos.push(revision({ kind: "undo", revision: last.id }));
    expect(isStanding(out.id, [out, ...undos])).toBe(true);
    expect(isStanding(out.id, [out, ...undos.slice(0, -1)])).toBe(false);
    expect(isStanding(undos[0].id, undos)).toBe(false);
    expect(isStanding(`${HERE}/r0`, undos)).toBe(false);
  });

  it("holds the last of two undos that name each other, and none that names itself", () => {
    const first = revision({ kind: "undo", revision: `${HERE}/r${number + 2}` });
    const last = revision({ kind: "undo", revision: first.id });
    const self = { kind: "undo", id: `${HERE}/r1`, at: T0, revision: `${HERE}/r1` } as const;
    const all = [first, last, self];
    expect(all.map((r) => isStanding(r.id, all))).toEqual([false, true, false]);
  });

  it("reads no undo of what was not made before it", () => {
    const out = revision({ kind: "exclude", sessions: [id(one)] });
    const undo = revision({ kind: "undo", revision: out.id });
    const early = revision({ kind: "undo", revision: out.id }, { at: out.at - 1 });
    const gone = revision({ kind: "undo", revision: `${HERE}/r0` });
    const first = revision({ kind: "undo", revision: `${HERE}/r${number + 2}` });
    const knot = [first, revision({ kind: "undo", revision: first.id })];
    const self = revision({ kind: "undo", revision: `${HERE}/r${number + 1}` });
    const ofLoose = revision({ kind: "undo", revision: gone.id });
    const list = [ofLoose, self, ...knot, gone, early, undo, out];
    expect(withoutLooseUndos(list)).toEqual([out, undo]);
  });
});

/** Changes made one after another over what the ones before left. */
function changesOf(seed: number, sessions: readonly Session[], count: number): Revision[] {
  const next = rng(seed);
  const made: Revision[] = [];
  for (let n = 0; n < count; n++) {
    const change = randomChange(read(sessions, made).sessions, next, made);
    made.push(revision(fullChange(change, HERE)));
  }
  return made;
}

const shuffled = <T>(items: readonly T[], next: () => number): T[] =>
  items
    .map((item) => [next(), item] as const)
    .sort(([a], [b]) => a - b)
    .map(([, item]) => item);

describe("revisions of random months", () => {
  const cases = SEEDS.map((seed) => {
    const sessions = month(seed);
    return [seed, sessions, changesOf(seed, sessions, 40)] as const;
  });

  it.each(cases)("seed %i: the order they came in changes nothing", (seed, sessions, made) => {
    const next = rng(seed + 1000);
    const text = JSON.stringify(read(sessions, made));
    for (let n = 0; n < 5; n++) {
      const some = shuffled(made, next);
      expect(JSON.stringify(read(shuffled(sessions, next), some))).toBe(text);
      const half = joinRevisions(some.slice(0, 20), some.slice(10));
      expect(JSON.stringify(read(sessions, half))).toBe(text);
    }
  });

  it.each(cases)("seed %i: twice is once", (_seed, sessions, made) => {
    expect(read(sessions, [...made, ...made])).toEqual(read(sessions, made));
    expect(joinRevisions(made, made)).toEqual(joinRevisions(made, []));
  });

  it.each(cases)("seed %i: all taken back leaves what was observed", (_seed, sessions, made) => {
    const undos = inForce(made).map((r) => revision({ kind: "undo", revision: r.id }));
    const back = read(sessions, [...made, ...undos]);
    expect(JSON.stringify(back.sessions)).toBe(JSON.stringify(sessions));
    expect(back.excluded).toEqual([]);
  });
});
