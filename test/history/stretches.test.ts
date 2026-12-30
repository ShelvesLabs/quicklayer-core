import { describe, expect, it } from "vitest";
import { exportHistory } from "../../src/history/export";
import { type ExportFile, readExport } from "../../src/history/import";
import { fullId } from "../../src/history/ids";
import { type Revision, type SessionChange, unitsOf } from "../../src/history/revisions";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { CaptureSignal } from "../../src/sessions/events";
import { buildSessions } from "../../src/sessions/sessions";
import type { PowerStretch } from "../../src/sessions/stretches";
import { HOUR, MINUTE, SECOND } from "../../src/shared/time";
import { events, rng, SEEDS, T0 } from "../helpers";
import { HERE, played } from "./changes";

const START = T0 - 20 * HOUR;

const stretches: PowerStretch[] = [
  {
    supply: "battery",
    start: START,
    ms: 25 * MINUTE,
    activeMs: 24 * MINUTE,
    from: 90,
    to: 0,
    energy: { value: 4.125, scope: "battery" },
    power: { value: 9.9, scope: "system", estimated: true },
  },
  { supply: "asleep", start: START + 26 * MINUTE, ms: 4 * MINUTE, activeMs: 0 },
  { supply: "external", start: START + 30 * MINUTE, ms: 28 * MINUTE, activeMs: 26 * MINUTE },
  {
    supply: "ups",
    start: START + 31 * MINUTE,
    ms: 2 * MINUTE,
    activeMs: 2 * MINUTE,
    joined: 3,
    times: { ups: 90 * SECOND, battery: 30 * SECOND },
  },
];
const read = played("7@5", START, { stretches });
const plain = played("7@9", START + 3 * HOUR);

const opened = (sessions = [read, plain]) =>
  HistoryStore.open(
    memoryKeyValue({
      meta: { schema: 2, nextSeq: 40, run: 1, overflow: 0, device: HERE },
      sessions,
    }),
  );
const textOf = (store: HistoryStore) =>
  exportHistory({ view: store.view(T0), now: T0, tzOffsetMin: 0 });
const entriesOf = (text: string) =>
  (JSON.parse(text) as { entries: Record<string, unknown>[] }).entries;
const withStretches = (text: string, change: (list: Record<string, unknown>[]) => unknown) => {
  const doc = JSON.parse(text) as { entries: { stretches?: Record<string, unknown>[] }[] };
  doc.entries[0].stretches = change(doc.entries[0].stretches ?? []) as Record<string, unknown>[];
  return readExport(JSON.stringify(doc)) as ExportFile;
};

describe("stretches in the history file", () => {
  it("are written with their units, only in a session that has them", async () => {
    const [first, second] = entriesOf(textOf(await opened()));
    expect(first.stretches).toEqual([
      {
        supply: "battery",
        start: new Date(START).toISOString(),
        seconds: 1500,
        activeSeconds: 1440,
        from: 90,
        to: 0,
        energy: { wh: 4.125, scope: "battery" },
        power: { watts: 9.9, scope: "system", estimated: true },
      },
      {
        supply: "asleep",
        start: new Date(START + 26 * MINUTE).toISOString(),
        seconds: 240,
        activeSeconds: 0,
      },
      {
        supply: "external",
        start: new Date(START + 30 * MINUTE).toISOString(),
        seconds: 1680,
        activeSeconds: 1560,
      },
      {
        supply: "ups",
        start: new Date(START + 31 * MINUTE).toISOString(),
        seconds: 120,
        activeSeconds: 120,
        joined: 3,
        times: { ups: 90, battery: 30 },
      },
    ]);
    expect(second).not.toHaveProperty("stretches");
  });

  it("come back as they were after a delete", async () => {
    const store = await opened();
    const text = textOf(store);
    await store.purge();
    expect(await store.merge(readExport(text) as ExportFile, T0)).toMatchObject({ sessions: 2 });
    const [back, other] = store.view(T0).sessions;
    expect(back.stretches).toEqual(stretches);
    expect(other).not.toHaveProperty("stretches");
    expect(textOf(store)).toBe(text);
  });

  it("keep their times to the second", async () => {
    const odd = { ...stretches[2], start: START + 499, ms: 61 * SECOND + 501, activeMs: 499 };
    const text = textOf(await opened([played("7@5", START, { stretches: [odd] })]));
    expect(readExport(text)?.sessions[0].session.stretches).toEqual([
      { supply: "external", start: START + 499, ms: 62 * SECOND, activeMs: 0 },
    ]);
  });

  it("make the entry one that does not check when one of them does not", async () => {
    const text = textOf(await opened());
    const bad: ((list: Record<string, unknown>[]) => unknown)[] = [
      () => [],
      () => "battery",
      ([first]) => Array.from({ length: 9 }, () => first),
      ([first]) => [{ ...first, supply: "solar" }],
      ([first]) => [{ ...first, start: "yesterday" }],
      ([first]) => [{ ...first, seconds: -1 }],
      ([first]) => [{ ...first, to: undefined }],
      ([first]) => [{ ...first, from: 101 }],
      ([first]) => [{ ...first, energy: { wh: 3 } }],
      ([first]) => [{ ...first, energy: { value: 3, scope: "battery" } }],
      ([first]) => [{ ...first, power: { watts: -2, scope: "system" } }],
      ([first]) => [{ ...first, power: { watts: 2, scope: "system", estimated: false } }],
      ([first]) => [{ ...first, joined: 1 }],
      ([, , , joined]) => [{ ...joined, times: { ups: 90, solar: 30 } }],
      ([, , , joined]) => [{ ...joined, times: { ups: 120 } }],
      ([, , , joined]) => [{ ...joined, times: { ups: 90, battery: 60 } }],
      ([, , , joined]) => [{ ...joined, from: 80, to: 70 }],
      ([, , external]) => [{ ...external, times: { external: 1000, ups: 680 } }],
      ([, , external]) => [{ ...external, energy: { wh: 3, scope: "battery" } }],
      ([, , external]) => [{ ...external, seconds: 1_000_000 }],
      ([, , external]) => [external, external, external],
      ([, , external]) => [{ ...external, activeSeconds: 1700 }],
      ([, , external]) => [{ ...external, start: "2025-01-01T00:00:00.000Z" }],
      ([first]) => [{ ...first, from: 10, to: 90 }],
      ([, asleep]) => [{ ...asleep, from: 80, to: 70 }],
      ([, asleep]) => [{ ...asleep, activeSeconds: 60 }],
      ([, asleep]) => [{ ...asleep, power: { watts: 2, scope: "system" } }],
    ];
    for (const change of bad) {
      const file = withStretches(text, change);
      expect([file.sessions.length, file.malformed]).toEqual([1, 1]);
    }
    const same = withStretches(text, (list) => list);
    expect([same.sessions.length, same.malformed]).toEqual([2, 0]);
  });
});

describe("the stretches the engine keeps", () => {
  const SUPPLIES = ["battery", "external", "ups", "unknown"] as const;

  function anyRead(r: () => number): CaptureSignal {
    const energy = { value: 10 + r() * 30, scope: "battery" } as const;
    const read = { supply: SUPPLIES[Math.floor(r() * 4)], level: Math.floor(r() * 101), energy };
    return { kind: "power", ...read, ...(r() < 0.3 && { changed: true }) };
  }

  /** Five hours of readings of any supply and level, with a short sleep now and then. */
  function evening(seed: number) {
    const r = rng(seed);
    const log = events().start(1, 0).add(1, 0, { kind: "idle", state: "active" });
    for (let minute = r() * 11; minute < 300; minute += 6 + r() * 11) {
      log.add(1, minute, anyRead(r));
      if (r() < 0.1)
        log.add(1, minute + 1, { kind: "suspend" }).add(1, minute + 5, { kind: "resume" });
    }
    return buildSessions(log.stop(1, 320).list(), T0 + 9 * HOUR).sessions;
  }

  it.each(SEEDS.slice(0, 40))("seed %i: come back from a file as they went", (seed) => {
    const sessions = evening(seed);
    const view = { sessions, daily: [], device: HERE };
    const file = readExport(exportHistory({ view, now: T0 + 9 * HOUR, tzOffsetMin: 0 }));
    expect([file?.sessions.length, file?.malformed]).toEqual([sessions.length, 0]);
  });
});

describe("stretches of a session the user changed", () => {
  let number = 0;
  const revision = (change: SessionChange): Revision => {
    number += 1;
    return { ...change, id: `${HERE}/r${number}`, at: T0 + number } as Revision;
  };
  const after = (...revisions: Revision[]) =>
    unitsOf({ sessions: [read, plain], corrections: [], revisions }, HERE).flatMap(
      (unit) => unit.sessions,
    );
  const id = fullId(read.id, HERE);

  it("stay when only its time or its game is set", () => {
    const timed = after(revision({ kind: "times", session: id, activeMs: 20 * MINUTE }));
    expect(timed.find((s) => s.id === read.id)?.stretches).toEqual(stretches);
    const moved = after(revision({ kind: "move", sessions: [id], appId: 12, name: "Ember Rally" }));
    expect(moved.find((s) => s.appId === 12)?.stretches).toEqual(stretches);
  });

  it("go when its hours are set, when it is cut and when it is joined", () => {
    const start = START + 5 * MINUTE;
    const changes: SessionChange[] = [
      { kind: "times", session: id, start, activeMs: 20 * MINUTE },
      { kind: "split", session: id, cut: START + 20 * MINUTE },
      { kind: "join", sessions: [id, fullId(plain.id, HERE)] },
    ];
    for (const change of changes) {
      const sessions = after(revision(change));
      expect(sessions.length).toBeGreaterThan(0);
      for (const s of sessions) expect(s).not.toHaveProperty("stretches");
    }
  });
});
