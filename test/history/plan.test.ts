import { describe, expect, it } from "vitest";
import { exportHistory } from "../../src/history/export";
import { readExport, type ExportFile } from "../../src/history/import";
import {
  type ImportPlan,
  linkGames,
  MAX_PLAN_ITEMS,
  type PlannedDay,
  type PlannedSession,
} from "../../src/history/plan";
import { type ImportPreview, previewFile, previewPlan } from "../../src/history/preview";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { rng, T0 } from "../helpers";

const HERE = "e".repeat(32);
const ACCOUNT = "a".repeat(32);
const OTHER = "b".repeat(32);

const recorded = (id: string, start: number, hours = 1): Session => ({
  id,
  appId: Number(id.split("@")[0]),
  account: ACCOUNT,
  start,
  end: start + hours * HOUR,
  activeMs: hours * HOUR,
  idleMs: 0,
  uncertainMs: 0,
  interruptions: 0,
  restarts: 0,
  resumed: false,
  endReason: "stop",
  flags: {},
  firstSeq: 1,
  lastSeq: 2,
  originSeq: 1,
});

const session = (id: string | undefined, start: number, more: Partial<PlannedSession> = {}) => ({
  ...(id !== undefined && { id }),
  appId: 1,
  name: "Moss Valley",
  account: ACCOUNT,
  start,
  end: start + HOUR,
  activeMs: 50 * MINUTE,
  ...more,
});

const plan = (parts: Partial<ImportPlan> = {}): ImportPlan => ({
  origin: "notebook",
  sessions: [],
  days: [],
  totals: [],
  leftOut: [],
  ...parts,
});

async function historyOf(sessions: readonly Session[] = [], policy = {}) {
  const kv = memoryKeyValue({
    meta: { schema: 2, nextSeq: 9, run: 0, overflow: 0, device: HERE },
    sessions,
  });
  return { kv, store: await HistoryStore.open(kv, { policy }) };
}

const previewed = (store: HistoryStore, brought: ImportPlan, now = T0) =>
  previewPlan(brought, store.view(now), { now }) as ImportPreview;

const total = (store: HistoryStore, now = T0) => {
  const { sessions, daily } = store.view(now);
  return [...sessions, ...daily].reduce((sum, each) => sum + each.activeMs, 0);
};

describe("the preview of a plan", () => {
  it("tells the period, the games, the accounts and what becomes of each entry", async () => {
    const { store } = await historyOf([recorded("1@1", T0 - 10 * HOUR)]);
    const brought = plan({
      sessions: [
        session("a", T0 - 20 * HOUR),
        session("b", T0 - 10 * HOUR + 30 * MINUTE),
        session("c", T0 - 5 * HOUR, { appId: 2, account: undefined }),
        session("d", T0 - 3 * HOUR, { appId: null, name: "Lantern Road" }),
        session("e", T0 - 2 * HOUR, { appId: null, name: "Lantern Road" }),
        session("f", T0 - MINUTE),
        session("g", T0 - HOUR, { activeMs: 2 * HOUR }),
        session("h", T0 - 800 * DAY),
      ],
      days: [
        {
          appId: 3,
          day: (T0 - 9 * DAY) / DAY - 0.5,
          start: T0 - 9 * DAY,
          end: T0 - 8 * DAY,
          sessions: 2,
          activeMs: HOUR,
        },
      ],
      totals: [{ appId: 1, activeMs: -HOUR }],
      leftOut: [
        { reason: "unfinished", count: 1 },
        { reason: "malformed", count: 2 },
      ],
    });
    expect(previewed(store, brought)).toEqual({
      from: T0 - 9 * DAY,
      to: T0 - 4 * HOUR,
      games: [3, 1, 2],
      accounts: [null, ACCOUNT],
      sessions: { added: 2, existing: 0, doubtful: 1 },
      days: { added: 1, existing: 0, doubtful: 0 },
      displaced: 0,
      unsure: 0,
      leftOut: [
        { reason: "unfinished", count: 1 },
        { reason: "malformed", count: 3 },
        { reason: "future", count: 1 },
        { reason: "too-old", count: 1 },
      ],
      unlinked: [{ name: "Lantern Road", entries: 2, activeMs: 100 * MINUTE }],
      totals: [{ appId: 1, activeMs: -HOUR }],
    });
  });

  it("brings nothing from an empty plan", async () => {
    const { store } = await historyOf();
    expect(previewed(store, plan())).toMatchObject({
      from: null,
      to: null,
      games: [],
      leftOut: [],
    });
  });

  it.each([
    [{ start: 5, end: 5 }],
    [{ start: -1 }],
    [{ start: T0 - 3 * HOUR + 0.5 }],
    [{ activeMs: -1 }],
    [{ appId: 0 }],
    [{ appId: null, name: undefined }],
    [{ account: "me" }],
    [{ id: "" }],
    [{ id: "x".repeat(201) }],
  ])("leaves out a session with %j", async (wrong) => {
    const { store } = await historyOf();
    const brought = plan({ sessions: [session("a", T0 - 3 * HOUR, wrong)] });
    expect(previewed(store, brought).leftOut).toEqual([{ reason: "malformed", count: 1 }]);
  });

  it("gives the same answer for the history's own file", async () => {
    const { store } = await historyOf([recorded("1@1", T0 - 10 * HOUR)]);
    const text = exportHistory({ view: store.view(T0), now: T0, tzOffsetMin: 0 });
    const file = readExport(text) as ExportFile;
    const counts = (view: HistoryStore) =>
      previewFile({ ...file, malformed: 1 }, view.view(T0), { now: T0 });
    expect(counts(store).sessions).toEqual({ added: 0, existing: 1, doubtful: 0 });
    expect(counts((await historyOf()).store)).toMatchObject({
      from: T0 - 10 * HOUR,
      to: T0 - 9 * HOUR,
      games: [1],
      accounts: [ACCOUNT],
      sessions: { added: 1, existing: 0, doubtful: 0 },
      leftOut: [{ reason: "malformed", count: 1 }],
    });
  });
});

describe("a repeated or doubtful session", () => {
  const start = T0 - 10 * HOUR;
  const imported = async (first: ImportPlan) => {
    const { store } = await historyOf();
    await store.mergePlan(first, T0);
    return store;
  };
  const once = plan({ sessions: [session("a", start)] });

  it("is a repeat by its source's id, whatever else changed", async () => {
    const store = await imported(once);
    const edited = plan({ sessions: [session("a", start + 20 * MINUTE)] });
    expect(previewed(store, edited).sessions).toMatchObject({ added: 0, existing: 1 });
  });

  it("is a repeat with no id when source, account, game, start and time agree", async () => {
    const store = await imported(plan({ sessions: [session(undefined, start)] }));
    const again = plan({ sessions: [session(undefined, start), session("late-id", start)] });
    expect(previewed(store, again).sessions).toMatchObject({ added: 0, existing: 2 });
  });

  it("is in doubt when an edit gave it another id", async () => {
    const store = await imported(once);
    const edited = plan({ sessions: [session("a2", start + 5 * MINUTE)] });
    expect(previewed(store, edited).sessions).toMatchObject({ added: 0, doubtful: 1 });
  });

  it("is in doubt when it crosses another source's play of the same account and game", async () => {
    const store = await imported(once);
    const crossing = (more: Partial<PlannedSession>) =>
      previewed(store, plan({ origin: "ledger", sessions: [session("x", start, more)] })).sessions;
    expect(crossing({}).doubtful).toBe(1);
    expect(crossing({ account: undefined }).doubtful).toBe(1);
    expect(crossing({ account: OTHER }).added).toBe(1);
    expect(crossing({ appId: 2 }).added).toBe(1);
    expect(crossing({ start: start + HOUR, end: start + 2 * HOUR }).added).toBe(1);
  });

  it("is in doubt when it crosses the game still running", async () => {
    const { store } = await historyOf();
    await store.startRun();
    await store.append({ kind: "app.start", appId: 1 }, T0 - HOUR, 0);
    const brought = plan({ sessions: [session("a", T0 - 90 * MINUTE)] });
    expect(previewed(store, brought).sessions.doubtful).toBe(1);
  });

  it("is told once inside one plan", async () => {
    const { store } = await historyOf();
    const twice = [session("a", start), session("a", start), session("b", start + 1000)];
    expect(previewed(store, plan({ sessions: twice })).sessions).toEqual({
      added: 1,
      existing: 1,
      doubtful: 1,
    });
  });

  it("is in doubt inside a folded day that is already told for", async () => {
    const early = T0 - 100 * DAY;
    const store = await imported(
      plan({ sessions: [session("a", early), session("b", early + 6 * HOUR)] }),
    );
    const more = [0, 3, 6].map((hour) => session(`${hour}`, early + hour * HOUR));
    expect(previewed(store, plan({ sessions: more })).sessions).toEqual({
      added: 0,
      existing: 2,
      doubtful: 1,
    });
  });

  it("stays a repeat after its day was folded, and a new one of that day still comes in", async () => {
    const early = T0 - 100 * DAY;
    const store = await imported(
      plan({ sessions: [session("a", early), session("b", early + 3 * HOUR)] }),
    );
    expect(store.view(T0).daily).toMatchObject([{ sessions: 2, origin: "notebook" }]);
    const later = plan({
      sessions: [
        session("a", early),
        session("b", early + 3 * HOUR),
        session("c", early + 6 * HOUR),
      ],
    });
    expect(await store.mergePlan(later, T0)).toMatchObject({ sessions: 1 });
    expect(store.view(T0).daily).toMatchObject([{ sessions: 3, activeMs: 150 * MINUTE }]);
  });
});

describe("a planned day", () => {
  const start = T0 - 60 * DAY;
  const day = { appId: 1, account: ACCOUNT, day: 20681, start, end: start + 8 * HOUR };
  const whole = { ...day, sessions: 2, activeMs: 3 * HOUR };

  it("comes in once, and a fuller copy of it is in doubt", async () => {
    const { store } = await historyOf();
    expect(await store.mergePlan(plan({ days: [whole, whole] }), T0)).toMatchObject({ daily: 1 });
    expect(previewed(store, plan({ days: [whole] })).days.existing).toBe(1);
    const fuller = { ...whole, activeMs: 4 * HOUR };
    expect(previewed(store, plan({ days: [fuller] })).days.doubtful).toBe(1);
  });

  it("is in doubt beside the same plan's sessions of that day", async () => {
    const { store } = await historyOf();
    const both = plan({ sessions: [session("a", start + HOUR)], days: [whole] });
    expect(previewed(store, both)).toMatchObject({ sessions: { added: 1 }, days: { doubtful: 1 } });
  });
});

describe("a planned day that is wrong", () => {
  const start = T0 - 60 * DAY;
  const day = { appId: 1, day: Math.floor(start / DAY), start, end: start + 8 * HOUR };

  it.each([
    [{ day: 1e12 }],
    [{ day: Math.floor(start / DAY) + 2 }],
    [{ sessions: 5000 }],
    [{ activeMs: 9 * HOUR }],
    [{ end: start + 4 * DAY }],
    [{ name: 7 }],
    [{ name: "x".repeat(501) }],
    [{ device: 7 }],
  ])("is left out with %j", async (wrong) => {
    const { store } = await historyOf();
    const days = [{ ...day, sessions: 2, activeMs: HOUR, ...wrong }];
    const found = previewed(store, plan({ days: days as unknown as ImportPlan["days"] }));
    expect(found.leftOut).toEqual([{ reason: "malformed", count: 1 }]);
  });

  it("counts what is no item at all, and keeps only the marks it knows", async () => {
    const { store } = await historyOf();
    const sessions = [
      null,
      5,
      session("a", T0 - DAY, { flags: { capped: true, odd: 1 } as never }),
    ];
    const totals = [undefined, { appId: 1, activeMs: 1e300 }];
    const brought = { sessions, totals } as unknown as Partial<ImportPlan>;
    expect(previewed(store, plan(brought)).leftOut).toEqual([{ reason: "malformed", count: 4 }]);
    expect(linkGames(plan(brought), new Map()).sessions).toHaveLength(3);
    await store.mergePlan(plan(brought), T0);
    expect(store.view(T0).sessions[0]?.flags).toEqual({ capped: true });
  });
});

describe("applying a plan", () => {
  it("keeps where each entry came from, with no battery, and its totals apart", async () => {
    const { kv, store } = await historyOf();
    const brought = plan({
      sessions: [session("a", T0 - 10 * HOUR, { end: T0 + 10, activeMs: 13 * HOUR })].map((s) => ({
        ...s,
        start: T0 - 20 * HOUR,
        end: T0 - HOUR,
      })),
      totals: [{ appId: 1, activeMs: 100 * HOUR }],
    });
    expect(await store.mergePlan(brought, T0)).toEqual({
      sessions: 1,
      daily: 0,
      malformed: 0,
      earlier: 1,
    });
    const [kept] = store.view(T0).sessions;
    expect(kept).toMatchObject({
      origin: "notebook",
      activeMs: 13 * HOUR,
    });
    expect(kept.flags.capped).toBeUndefined();
    expect(kept).not.toHaveProperty("battery");
    expect(JSON.stringify(kv.dump().sessions)).not.toContain(String(100 * HOUR));
  });

  it("carries the source through the file, and is the same entry on another device", async () => {
    const { store } = await historyOf();
    const brought = plan({ sessions: [session("a", T0 - 9 * HOUR), session("b", T0 - 90 * DAY)] });
    await store.mergePlan(brought, T0);
    const text = exportHistory({ view: store.view(T0), now: T0, tzOffsetMin: 0 });
    const there = await HistoryStore.open(memoryKeyValue());
    await there.merge(readExport(text) as ExportFile, T0);
    expect(there.view(T0).sessions[0]).toMatchObject({ origin: "notebook" });
    expect(there.view(T0).daily[0]).toMatchObject({ origin: "notebook" });
    expect(previewed(there, brought).sessions).toMatchObject({ added: 0, existing: 2 });
  });

  it("gives way to the recorded play a file brings at the same time, and says so", async () => {
    const mine = [recorded("1@1", T0 - 10 * HOUR), recorded("1@4", T0 - 60 * DAY, 2)];
    const own = (await historyOf(mine)).store;
    const text = exportHistory({ view: own.view(T0), now: T0, tzOffsetMin: 0 });
    const others = plan({
      sessions: [
        session("a", T0 - 10 * HOUR + 30 * MINUTE),
        session("b", T0 - 5 * HOUR),
        session("c", T0 - 60 * DAY),
        session("d", T0 - 60 * DAY + 5 * HOUR),
      ],
    });
    const file = readExport(text) as ExportFile;
    const { store } = await historyOf();
    await store.mergePlan(others, T0);
    expect(store.previewFile(file, T0)).toMatchObject({ displaced: 2 });
    expect(await store.merge(file, T0)).toEqual({
      sessions: 1,
      daily: 1,
      malformed: 0,
      doubtful: 2,
    });
    const { sessions, daily } = store.view(T0);
    expect(sessions.map((s) => s.origin)).toEqual([undefined, "notebook"]);
    expect(daily.map((d) => [d.origin, d.sessions, d.activeMs])).toEqual([
      [undefined, 1, 2 * HOUR],
    ]);
    expect(await store.merge(file, T0)).toEqual({ sessions: 0, daily: 0, malformed: 0 });
    expect(previewed(store, others).sessions).toEqual({ added: 1, existing: 1, doubtful: 2 });
  });

  it("leaves in doubt a file's session of another source that crosses recorded play", async () => {
    const other = (await historyOf()).store;
    await other.mergePlan(plan({ sessions: [session("a", T0 - 10 * HOUR)] }), T0);
    const text = exportHistory({ view: other.view(T0), now: T0, tzOffsetMin: 0 });
    const { store } = await historyOf([recorded("1@1", T0 - 10 * HOUR)]);
    expect(await store.merge(readExport(text) as ExportFile, T0)).toEqual({
      sessions: 0,
      daily: 0,
      malformed: 0,
      doubtful: 1,
    });
  });

  it("never folds recorded sessions to make room", async () => {
    const { store } = await historyOf(
      [1, 2, 3].map((n) => recorded(`2@${n}`, T0 - n * DAY)),
      { maxSessions: 4 },
    );
    const two = [session("a", T0 - 2 * DAY), session("b", T0 - 3 * DAY)];
    expect(await store.mergePlan(plan({ sessions: two }), T0)).toBe("too-large");
    expect(await store.mergePlan(plan({ sessions: two.slice(1) }), T0)).toMatchObject({
      sessions: 1,
    });
  });

  it("writes once, and the preview writes nothing", async () => {
    const { kv, store } = await historyOf([recorded("1@1", T0 - 40 * DAY)]);
    const before = JSON.stringify(kv.dump());
    const brought = plan({ sessions: [session("a", T0 - 10 * HOUR)] });
    expect(store.previewPlan(brought, T0)).toMatchObject({ sessions: { added: 1 } });
    expect(JSON.stringify(kv.dump())).toBe(before);
    const written: string[] = [];
    const set = kv.set.bind(kv);
    kv.set = async (key, value) => {
      written.push(key);
      await set(key, value);
    };
    await store.mergePlan(brought, T0);
    expect(written.filter((key) => key === "sessions")).toHaveLength(1);
    expect(written.filter((key) => key === "daily")).toHaveLength(1);
  });

  it("refuses a bad source, too many items and more than the history has room for", async () => {
    const { kv, store } = await historyOf([], { quotaBytes: 3_000 });
    const before = JSON.stringify(kv.dump());
    const many = Array.from({ length: 30 }, (_, i) => session(`${i}`, T0 - (i + 40) * DAY));
    expect(await store.mergePlan(plan({ origin: "My notes" }), T0)).toBe("bad-origin");
    expect(await store.mergePlan(plan({ sessions: many }), T0)).toBe("too-large");
    const crowd = Array.from({ length: MAX_PLAN_ITEMS + 1 }, () => session("a", T0 - DAY));
    expect(await store.mergePlan(plan({ sessions: crowd }), T0)).toBe("too-many");
    expect(JSON.stringify(kv.dump())).toBe(before);
  });

  it("refuses on a read-only history", async () => {
    const newer = await HistoryStore.open(
      memoryKeyValue({ meta: { schema: 99, nextSeq: 1, run: 0, overflow: 0, device: HERE } }),
    );
    expect(await newer.mergePlan(plan(), T0)).toBeNull();
  });

  it("links a game only by the name it is given for", async () => {
    const { store } = await historyOf();
    const brought = plan({
      sessions: [
        session("a", T0 - 9 * HOUR, { appId: null, name: "Lantern Road" }),
        session("b", T0 - 7 * HOUR, { appId: null, name: "Old Harbor" }),
        session("c", T0 - 5 * HOUR, { appId: 5, name: "Lantern Road" }),
      ],
    });
    const linked = linkGames(brought, new Map([["Lantern Road", 7]]));
    expect(await store.mergePlan(linked, T0)).toMatchObject({ sessions: 2 });
    expect(store.view(T0).sessions.map((s) => s.appId)).toEqual([7, 5]);
  });
});

const PLAN_SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

/** A random source: sessions and days over four months, some repeated, some crossing. */
function randomPlan(seed: number, origin: string): ImportPlan {
  const r = rng(seed);
  const to = (n: number) => Math.floor(r() * n);
  const start = () => T0 - DAY - to(120) * DAY + to(20) * HOUR;
  const sessions = Array.from({ length: 5 + to(60) }, () => {
    const at = start();
    const lasted = (1 + to(5)) * 30 * MINUTE;
    return {
      ...(r() < 0.7 && { id: `${to(200)}` }),
      appId: 1 + to(3),
      ...(r() < 0.8 && { account: r() < 0.5 ? ACCOUNT : OTHER }),
      start: at,
      end: at + lasted,
      activeMs: Math.floor(lasted * r()),
    };
  });
  const days = Array.from({ length: to(20) }, () => {
    const at = start();
    const [day, sessionsThen] = [Math.floor(at / DAY), 1 + to(3)];
    return {
      appId: 1 + to(3),
      day,
      start: at,
      end: at + HOUR,
      sessions: sessionsThen,
      activeMs: to(HOUR),
    };
  });
  return plan({ origin, sessions, days });
}

const randomHistory = (seed: number) => {
  const r = rng(seed * 977);
  return Array.from({ length: 12 }, (_, i) =>
    recorded(`${1 + Math.floor(r() * 3)}@${i + 1}`, T0 - DAY - Math.floor(r() * 90 * 24) * HOUR),
  );
};

describe("random plans", () => {
  it.each(PLAN_SEEDS)("seed %i: a plan applied twice leaves what the first left", async (seed) => {
    const { kv, store } = await historyOf(randomHistory(seed));
    const brought = randomPlan(seed, "notebook");
    const added = previewed(store, brought);
    const report = await store.mergePlan(brought, T0);
    expect(report).toMatchObject({ sessions: added.sessions.added, daily: added.days.added });
    const first = kv.dump();
    expect(await store.mergePlan(brought, T0)).toMatchObject({ sessions: 0, daily: 0 });
    expect(kv.dump()).toEqual(first);
    const reopened = await HistoryStore.open(kv);
    expect(await reopened.mergePlan(brought, T0 + DAY)).toMatchObject({ sessions: 0, daily: 0 });
  });

  it.each(PLAN_SEEDS)(
    "seed %i: the order of two plans keeps the total of what is in no doubt",
    async (seed) => {
      const plans = [randomPlan(seed, "notebook"), randomPlan(seed + 1000, "ledger")];
      const recordedHere = randomHistory(seed);
      const everything = [...plans.flatMap((p) => [...p.sessions, ...p.days]), ...recordedHere];
      const beside = (one: PlannedSession, other: PlannedDay | PlannedSession) =>
        (one.id !== undefined && "id" in other && one.id === other.id) ||
        (one.appId === other.appId && one.start < other.end + DAY && other.start < one.end + DAY);
      // Nothing of its game within a day of it: no order puts it in doubt.
      const clear = plans.map((p) => ({
        ...p,
        days: [],
        sessions: p.sessions.filter((s) => everything.filter((o) => beside(s, o)).length === 1),
      }));
      const after = async (applied: readonly ImportPlan[], policy = {}) => {
        const { store } = await historyOf(recordedHere, policy);
        for (const each of applied) await store.mergePlan(each, T0);
        return store;
      };
      const wanted = clear.flatMap((p) => p.sessions);
      const gained = wanted.reduce((sum, s) => sum + s.activeMs, 0);
      const base = total(await after([]));
      expect(total(await after(clear)) - base).toBe(gained);
      expect(total(await after([...clear].reverse())) - base).toBe(gained);
      // Beside everything the plans hold in doubt, the clear ones are all there in both orders.
      const starts = new Set(wanted.map((s) => `${s.appId}/${s.start}`));
      for (const order of [plans, [...plans].reverse()]) {
        const { sessions } = (await after(order, { retentionDays: 365 })).view(T0);
        const kept = sessions.filter((s) => starts.has(`${s.appId}/${s.start}`));
        expect(kept.reduce((sum, s) => sum + s.activeMs, 0)).toBe(gained);
      }
    },
  );
});

describe("what an import would fold", () => {
  it("is told of the sessions going in, never of the ones here already", async () => {
    const old = [1, 2, 3].map((n) => recorded(`1@${n}`, T0 - (40 + n) * DAY));
    const recent = [4, 5].map((n) => recorded(`1@${n}`, T0 - n * DAY));
    const { store: roomy } = await historyOf([...old, ...recent], { retentionDays: 365 });
    const text = exportHistory({ view: roomy.view(T0), now: T0, tzOffsetMin: 0 });
    const file = readExport(text) as ExportFile;
    const { store } = await historyOf(old);
    await store.compact(T0);
    const preview = store.previewFile(file, T0);
    expect(preview.sessions).toMatchObject({ added: 2, existing: 3 });
    expect(preview).not.toHaveProperty("folding");
    const { store: empty } = await historyOf();
    expect(empty.previewFile(file, T0)).toMatchObject({ sessions: { added: 5 }, folding: 3 });
    const older = plan({ sessions: [session("a", T0 - 50 * DAY), session("b", T0 - DAY)] });
    expect(previewed(empty, older)).toMatchObject({ sessions: { added: 2 }, folding: 1 });
  });
});
