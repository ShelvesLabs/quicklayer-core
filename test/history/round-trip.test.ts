import { describe, expect, it } from "vitest";
import { exportHistory } from "../../src/history/export";
import { readExport, type ExportFile } from "../../src/history/import";
import type { DailyAggregate } from "../../src/history/records";
import { playOf } from "../../src/history/ids";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { batteryPerHour } from "../../src/stats/habits";
import { replay, SEEDS, stream, T0 } from "../helpers";

const HERE = "e".repeat(32);
const THERE = "d".repeat(32);
const ACCOUNT = "a".repeat(32);

const plain: Session = {
  id: "910002@20",
  appId: 910002,
  name: "Moss Valley",
  start: T0 - 6 * HOUR,
  end: T0 - 5 * HOUR,
  activeMs: HOUR,
  idleMs: 0,
  uncertainMs: 0,
  interruptions: 0,
  restarts: 0,
  resumed: false,
  endReason: "stop",
  flags: {},
  battery: { state: "discharge", from: 90, to: 78 },
  firstSeq: 20,
  lastSeq: 25,
  originSeq: 20,
};

const eventful: Session = {
  ...plain,
  id: "910001@1",
  appId: 910001,
  name: "Starfall Tactics",
  account: ACCOUNT,
  start: T0 - 9 * HOUR,
  end: T0 - 7 * HOUR,
  activeMs: 90 * MINUTE,
  idleMs: 30 * MINUTE,
  uncertainMs: 12 * MINUTE,
  interruptions: 3,
  restarts: 1,
  resumed: true,
  endReason: "suspend",
  flags: { suspendUncertain: true },
  battery: { state: "charge", from: 60, to: 80, used: 14, usedMs: 40 * MINUTE, unplugged: true },
};

const lanternDay: DailyAggregate = {
  appId: 910003,
  day: Math.floor((T0 - 40 * DAY) / DAY),
  device: HERE,
  start: T0 - 40 * DAY,
  end: T0 - 40 * DAY + 5 * HOUR,
  sessions: 3,
  activeMs: 4 * HOUR,
  longestMs: 3 * HOUR,
  continued: 2,
};

const kept = {
  meta: { schema: 2, nextSeq: 40, run: 1, overflow: 0, device: HERE },
  sessions: [eventful, plain],
  daily: [lanternDay],
  corrections: [{ sessionId: eventful.id, activeMs: 70 * MINUTE, at: T0 - 2 * HOUR }],
};

const opened = (values: Record<string, unknown> = kept) =>
  HistoryStore.open(memoryKeyValue(values), { newDeviceId: () => THERE });

const textOf = (store: HistoryStore, now = T0) =>
  exportHistory({ view: store.view(now), now, tzOffsetMin: 0 });
const read = (text: string) => readExport(text) as ExportFile;

/** The event numbers are the device's bookkeeping: a file carries only the play of a session a
 *  sleep split. */
const played = (sessions: readonly Session[]) =>
  sessions.map((s) => {
    const { firstSeq: _first, lastSeq: _last, originSeq: _origin, ...rest } = s;
    return { ...rest, play: playOf(s) };
  });

async function afterDelete(store: HistoryStore): Promise<HistoryStore> {
  const text = textOf(store);
  await store.purge();
  await store.merge(read(text), T0);
  return store;
}

describe("a history through its file", () => {
  it("comes back whole after a delete, as this device's own", async () => {
    const store = await opened();
    const before = store.view(T0);
    const text = textOf(store);
    const after = (await afterDelete(store)).view(T0);
    expect(played(after.sessions)).toEqual(played(before.sessions));
    expect(after.daily).toEqual(before.daily);
    expect(textOf(store)).toBe(text);
    expect(after.sessions[0]?.corrected).toEqual({
      observedMs: 90 * MINUTE,
      uncertainMs: 12 * MINUTE,
      at: T0 - 2 * HOUR,
    });
  });

  it("adds nothing the second time", async () => {
    const store = await opened();
    const file = read(textOf(store));
    await store.purge();
    expect(await store.merge(file, T0)).toEqual({ sessions: 2, daily: 1, malformed: 0 });
    expect(await store.merge(file, T0)).toEqual({ sessions: 0, daily: 0, malformed: 0 });
  });

  it("keeps the battery used per hour of a history that came back", async () => {
    const store = await opened();
    const rates = batteryPerHour(store.view(T0).sessions, 0);
    expect([...rates]).toEqual([[910002, 12]]);
    await afterDelete(store);
    expect(batteryPerHour(store.view(T0).sessions, 0)).toEqual(rates);
  });

  it("stays another device's on another device, with the same text", async () => {
    const text = textOf(await opened());
    const there = await opened({});
    await there.merge(read(text), T0);
    expect(there.view(T0).sessions.map((s) => s.device)).toEqual([HERE, HERE]);
    expect(textOf(there).replace(THERE, HERE)).toBe(text);
  });

  it("numbers the next event past the sessions that came back", async () => {
    const kv = memoryKeyValue({ ...kept, meta: { ...kept.meta, nextSeq: 1 }, sessions: [] });
    const store = await HistoryStore.open(kv);
    await store.merge(read(textOf(await opened())), T0);
    await store.startRun();
    expect((await store.append({ kind: "checkpoint" }, T0, T0))?.seq).toBe(21);
    await store.flush();
    const again = await HistoryStore.open(
      memoryKeyValue({ ...kept, meta: { ...kept.meta, nextSeq: 1 } }),
    );
    await again.startRun();
    expect((await again.append({ kind: "checkpoint" }, T0, T0))?.seq).toBe(21);
  });

  it("writes a detail only when it says something", async () => {
    const { entries } = JSON.parse(textOf(await opened())) as { entries: object[] };
    const [day, session, other] = entries.map((e) => Object.keys(e));
    expect(day?.slice(-2)).toEqual(["longestSeconds", "continued"]);
    expect(session?.slice(session.indexOf("marks") + 1)).toEqual([
      "idleSeconds",
      "uncertainSeconds",
      "interruptions",
      "restarts",
      "resumed",
      "play",
      "endReason",
      "correctedAt",
      "battery",
    ]);
    expect(other?.slice(other.indexOf("marks") + 1)).toEqual(["battery"]);
    expect(entries[2]).toMatchObject({ battery: { state: "discharge", from: 90, to: 78 } });
  });

  it("leaves out the time of a correction that no calendar has", async () => {
    const corrections = [{ ...kept.corrections[0], at: 1e300 }];
    const store = await opened({ ...kept, corrections });
    const { entries } = JSON.parse(textOf(store)) as { entries: object[] };
    expect(entries[1]).toMatchObject({ source: "manual" });
    expect(entries[1]).not.toHaveProperty("correctedAt");
    await afterDelete(store);
    expect(store.view(T0).sessions[0]?.corrected?.at).toBe(T0);
  });

  it("keeps a session as long as a day, with its time without input", async () => {
    const day = { start: T0 - 30 * HOUR, end: T0 - 6 * HOUR, activeMs: 24 * HOUR };
    const long = { ...plain, ...day, uncertainMs: 20 * HOUR, noInputMs: 20 * HOUR };
    const store = await afterDelete(await opened({ ...kept, sessions: [long] }));
    expect(store.view(T0).sessions[0]).toMatchObject({ ...day, noInputMs: 20 * HOUR });
  });

  it("never rounds a little idle or estimated time down to none", async () => {
    const brief = { ...plain, idleMs: 200, uncertainMs: 1 };
    const store = await afterDelete(await opened({ ...kept, sessions: [brief] }));
    expect(store.view(T0).sessions[0]).toMatchObject({ idleMs: 1000, uncertainMs: 1000 });
  });
});

describe("the details of an entry", () => {
  const doc = async () => JSON.parse(textOf(await opened()));

  it("may all be missing: the entry reads with none of them", async () => {
    const file = await doc();
    const [day, session] = file.entries;
    for (const key of ["idleSeconds", "uncertainSeconds", "interruptions", "restarts", "resumed"])
      delete session[key];
    for (const key of ["endReason", "correctedAt"]) delete session[key];
    session.battery = { state: "charge", from: 60, to: 80 };
    delete day.longestSeconds;
    delete day.continued;
    const { sessions, daily, malformed } = read(JSON.stringify(file));
    expect(malformed).toBe(0);
    expect(sessions[0]).toMatchObject({ correctedMs: 70 * MINUTE });
    expect(sessions[0]).not.toHaveProperty("correctedAt");
    expect(sessions[0]?.session).toMatchObject({
      idleMs: 0,
      uncertainMs: 0,
      interruptions: 0,
      restarts: 0,
      resumed: false,
      endReason: "stop",
      battery: { state: "charge", from: 60, to: 80 },
    });
    expect(daily[0]).toMatchObject({ longestMs: 80 * MINUTE, continued: 0 });
  });

  it.each([
    [1, { idleSeconds: -1 }],
    [1, { uncertainSeconds: 3650 * 86_400 + 1 }],
    [1, { noInputSeconds: -1 }],
    [1, { interruptions: 1.5 }],
    [1, { restarts: "1" }],
    [1, { resumed: "yes" }],
    [1, { endReason: "open" }],
    [1, { correctedAt: "2026-10-15" }],
    [1, { battery: { state: "charge", from: 60, to: 80, used: 0 } }],
    [1, { battery: { state: "charge", from: 60, to: 80, usedSeconds: -5 } }],
    [1, { battery: { state: "charge", from: 60, to: 80, unplugged: false } }],
    [0, { longestSeconds: null }],
    [0, { longestSeconds: 1e12 }],
    [0, { activeSeconds: 3.6e15 }],
    [0, { sessions: 1e9 }],
    [0, { end: "9999-01-01T00:00:00.000Z" }],
    [1, { end: "9999-01-01T00:00:00.000Z" }],
    [1, { start: "0001-01-01T00:00:00.000Z" }],
    [1, { idleSeconds: 1e12 }],
    [1, { name: "x".repeat(2001) }],
    [0, { continued: -1 }],
  ])("skip entry %i when wrong: %j", async (at, wrong) => {
    const file = await doc();
    Object.assign(file.entries[at], wrong);
    const { sessions, daily, malformed } = read(JSON.stringify(file));
    expect(malformed).toBe(1);
    expect(sessions.length + daily.length).toBe(2);
  });
});

describe("random histories through their file", () => {
  it.each(SEEDS)("seed %i: export, delete, import and export give the same text", async (seed) => {
    const { events } = stream(seed, false, 100);
    const store = await HistoryStore.open(memoryKeyValue(), {
      policy: { retentionDays: 1 + (seed % 3) },
    });
    await replay(store, events);
    const now = (events.at(-1)?.at ?? 0) + HOUR;
    await store.startRun();
    const first = textOf(store, now);
    const before = store.view(now);
    await store.purge();
    await store.merge(read(first), now);
    expect(textOf(store, now)).toBe(first);
    expect(store.view(now).sessions.map((s) => s.id)).toEqual(before.sessions.map((s) => s.id));
    expect(await store.merge(read(first), now)).toEqual({ sessions: 0, daily: 0, malformed: 0 });
  });
});
