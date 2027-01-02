import { describe, expect, it, vi } from "vitest";
import { sharedEngine } from "../../src/capture/shared-engine";
import { createEngine } from "../../src/engine/engine";
import { readBackup } from "../../src/history/backup";
import { shortSessions } from "../../src/history/short-sessions";
import { HistoryStore } from "../../src/history/store";
import type { KeyValue } from "../../src/history/storage";
import { historyProvider } from "../../src/deck-shelves/history";
import { memoryKeyValue } from "../../src/platform";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { manualTime, T0 } from "../../src/testing/time";
import { rng, SEEDS } from "../helpers";
import { asEarlierBuild } from "../history/builds";
import { HERE, holding, month, played, randomChange, THERE } from "../history/changes";

const SIX = ["corrections", "daily", "meta", "prefs", "raw", "sessions"];
const NOTEBOOK = { origin: "notebook", sessions: [], days: [], leftOut: [] };

const sessions = month(4).map((s) => ({ ...s, end: s.end - s.idleMs, idleMs: 0 }));

async function engineWith(
  restorePoints: KeyValue = memoryKeyValue(),
  held: Record<string, unknown> = holding(sessions),
) {
  const { clock, scheduler } = manualTime();
  const kv = memoryKeyValue(held);
  const engine = createEngine({
    kv,
    storage: "memory",
    source: null,
    clock,
    scheduler,
    data: { restorePoints },
  });
  await engine.start();
  return { engine, kv };
}

type Engine = Awaited<ReturnType<typeof engineWith>>["engine"];

const keysOf = (held: object) => Object.keys(held).sort();

/** The history's keys in a backup taken now. */
async function backedUp(engine: Engine) {
  const backup = await engine.backupFile();
  const read = await readBackup(backup?.ok ? backup.text : "");
  return typeof read === "string" ? read : keysOf(read.history);
}

const points = async (engine: Engine) => (await engine.restorePoints())?.length;
const exclude = (...ids: string[]) => ({ kind: "exclude", sessions: ids }) as const;
const month30 = (engine: Engine) =>
  engine.summary({ from: engine.today() - 29, to: engine.today() });

const pickOf = <T>(items: readonly T[], next: () => number): T | undefined =>
  items[Math.floor(next() * items.length)];

/** Now and then a restore point, or the way back to one. */
async function pointAtRandom(engine: Engine, next: () => number) {
  const saved = (await engine.restorePoints()) ?? [];
  const dice = next();
  if (dice < 0.15) await engine.makeRestorePoint();
  const back = dice > 0.85 ? pickOf(saved, next) : undefined;
  if (back) await engine.useRestorePoint(back.id);
}

/** One thing a person may do, and the revision it made. */
async function actAtRandom(engine: Engine, next: () => number): Promise<string[]> {
  await pointAtRandom(engine, next);
  const { sessions: shown = [], revised } = engine.historyView()?.view ?? {};
  const change = randomChange(shown, next, revised?.revisions);
  const outcome = await engine.revise(change, { withoutRestorePoint: true });
  return outcome.ok ? [outcome.revision] : [];
}

describe("revising through the engine", () => {
  it("publishes a revision and reads the new totals everywhere", async () => {
    const { engine } = await engineWith();
    const before = month30(engine).sessions;
    const { revision } = engine.state.get();
    const outcome = await engine.revise(exclude(sessions[3].id));
    expect(outcome.ok).toBe(true);
    expect(engine.state.get().revision).toBeGreaterThan(revision);
    expect(engine.state.get().sessions30).toBe(sessions.length - 1);
    expect(month30(engine).sessions).toBe(before - 1);
    expect(await points(engine)).toBe(0);
    const again = await engine.revise({
      kind: "undo",
      revision: outcome.ok ? outcome.revision : "",
    });
    expect(again.ok).toBe(true);
    expect(month30(engine).sessions).toBe(before);
  });

  it("takes several out after one restore point, and brings them back as one", async () => {
    const { engine } = await engineWith();
    const before = month30(engine);
    const view = engine.historyView()?.view ?? { sessions: [] };
    const found = shortSessions(view, { maxMs: 60 * MINUTE, now: T0 });
    expect(found.sessions.length).toBeGreaterThan(3);
    const ids = found.sessions.map((s) => s.id);
    const outcome = await engine.revise(exclude(...ids));
    expect(await points(engine)).toBe(1);
    expect(month30(engine).sessions).toBe(before.sessions - ids.length);
    await engine.revise({ kind: "undo", revision: outcome.ok ? outcome.revision : "" });
    expect(await points(engine)).toBe(1);
    expect(month30(engine)).toEqual(before);
  });

  it("stops before the restore point when refused, and at it when none is saved", async () => {
    const full = { ...memoryKeyValue(), set: () => Promise.reject(new Error("disk full")) };
    const { engine, kv } = await engineWith(full);
    const before = JSON.stringify(kv.dump());
    const two = exclude(sessions[0].id, sessions[1].id);
    expect(await engine.revise(exclude("9@9", "9@8"))).toEqual({ ok: false, reason: "unknown" });
    expect(engine.previewRevision(two)).toEqual({ ok: true, crosses: [] });
    expect(await engine.revise(two)).toEqual({ ok: false, reason: "no-restore-point" });
    expect(await engine.removeForGood([sessions[0].id])).toBe(false);
    expect(JSON.stringify(kv.dump())).toBe(before);
    expect((await engine.revise(two, { withoutRestorePoint: true })).ok).toBe(true);
    expect(await engine.removeForGood([sessions[0].id], { withoutRestorePoint: true })).toBe(true);
  });

  it("checks a change of one session once, and publishes nothing of a refused one", async () => {
    const { engine } = await engineWith();
    const previews = vi.spyOn(HistoryStore.prototype, "previewRevision");
    const { revision } = engine.state.get();
    expect(await engine.revise(exclude("9@9"))).toEqual({ ok: false, reason: "unknown" });
    expect(engine.state.get().revision).toBe(revision);
    expect((await engine.revise(exclude(sessions[0].id))).ok).toBe(true);
    expect(previews).not.toHaveBeenCalled();
    expect((await engine.revise(exclude(sessions[1].id, sessions[2].id))).ok).toBe(true);
    expect(previews).toHaveBeenCalledTimes(1);
    previews.mockRestore();
  });

  it("deletes for good after a restore point, which has them", async () => {
    const { engine } = await engineWith();
    const [{ id }] = sessions;
    expect(await engine.removeForGood(["9@9"])).toBe(false);
    expect(await points(engine)).toBe(0);
    expect(await engine.removeForGood([id])).toBe(true);
    const [point] = (await engine.restorePoints()) ?? [];
    const has = () => engine.historyView()?.view.sessions.some((s) => s.id === id);
    expect(has()).toBe(false);
    expect(await engine.useRestorePoint(point.id)).toBe("restored");
    expect(has()).toBe(true);
    expect(engine.historyView()?.view).not.toHaveProperty("revised");
  });

  it("brings the revisions back with a restore point and with a backup", async () => {
    const { engine } = await engineWith();
    await engine.revise({ kind: "move", sessions: [sessions[0].id], appId: 8 });
    const saved = engine.historyView()?.view.sessions;
    const backup = await engine.backupFile();
    const text = backup?.ok ? backup.text : "";
    await engine.makeRestorePoint();
    const [point] = (await engine.restorePoints()) ?? [];
    await engine.purge();
    expect(await engine.restoreBackup(text)).toMatchObject({
      sessions: sessions.length,
      revised: 1,
    });
    expect(engine.historyView()?.view.sessions).toMatchObject(
      (saved ?? []).map(({ id, appId }) => ({ id, appId })),
    );
    await engine.purge();
    await engine.useRestorePoint(point.id);
    expect(engine.historyView()?.view.sessions).toEqual(saved);
  });

  it("tells how many revisions lost their sessions to an earlier version", async () => {
    const out = (n: number, id: string) => ({
      id: `${HERE}/r${n}`,
      at: n,
      ...exclude(`${HERE}/${id}`),
    });
    const [gone, held] = [out(5, "1@1"), out(6, sessions[0].id)];
    const revisions = { list: [gone, held], retired: {} };
    const { engine, kv } = await engineWith(undefined, holding(sessions, { revisions }));
    expect(engine.state.get().orphanedRevisions).toBe(1);
    expect(kv.dump().revisions).toMatchObject({ list: [held] });
    expect((await engineWith()).engine.state.get()).not.toHaveProperty("orphanedRevisions");
  });

  it("takes back from beside the restore points what an earlier version wrote there", async () => {
    const first = await engineWith();
    await first.engine.revise(exclude(sessions[3].id));
    await first.engine.dispose();
    const { revisions, ...six } = first.kv.dump();
    const points = memoryKeyValue({
      evisions: { version: 1, revision: 1, updatedAt: 0, value: revisions },
    });
    const { engine, kv } = await engineWith(points, six);
    expect(kv.dump().revisions).toEqual(revisions);
    expect(points.dump()).not.toHaveProperty("evisions");
    expect(engine.historyView()?.view.revised?.excluded).toMatchObject([{ id: sessions[3].id }]);
  });

  it("leaves nothing of a purge but its date beside the history, here or in a backup", async () => {
    const { engine, kv } = await engineWith();
    await engine.revise({ kind: "move", sessions: [sessions[0].id], appId: 8 });
    await engine.importPlan({ ...NOTEBOOK, totals: [{ appId: 4, activeMs: HOUR }] });
    expect(kv.dump()).toMatchObject({
      revisions: { list: [{ appId: 8 }] },
      earlier: [{ appId: 4 }],
    });
    const left = memoryKeyValue(kv.dump());
    await (await HistoryStore.open(asEarlierBuild(left))).purge();
    const after = await engineWith(undefined, left.dump());
    expect(keysOf(after.kv.dump())).toEqual(SIX);
    expect(await backedUp(after.engine)).toEqual(SIX);
    await engine.purge();
    expect(keysOf(kv.dump())).toEqual(["deleted-at", "meta", "prefs"]);
    expect(await backedUp(engine)).not.toContain("deleted-at");
  });

  it("leaves nothing of a session deleted for good in the file or in a backup", async () => {
    const { engine } = await engineWith();
    const [gone, stays] = sessions;
    await engine.revise(exclude(gone.id, stays.id), { withoutRestorePoint: true });
    expect(await engine.removeForGood([gone.id])).toBe(true);
    const backup = await engine.backupFile();
    const read = await readBackup(backup?.ok ? backup.text : "");
    const left = JSON.stringify([read, engine.exportFile()]);
    const traces = [`${gone.id}"`, String(gone.start), new Date(gone.start).toISOString()];
    expect(traces.filter((trace) => left.includes(trace))).toEqual([]);
    expect(left).toContain(`${stays.id}"`);
    expect(left).toContain(`"@${gone.id.split("@")[1]}"`);
  });

  const numberOf = (outcome: Awaited<ReturnType<Engine["revise"]>>) =>
    outcome.ok ? Number(outcome.revision.split("/r")[1]) : Number.NaN;
  const read = (engine: Engine) => {
    const { sessions: shown = [], revised } = engine.historyView()?.view ?? {};
    const lines = (list: readonly { id: string; appId: number }[]) =>
      list.map((s) => `${s.id.split("/").pop()} ${s.appId}`).sort();
    return [lines(shown), lines(revised?.excluded ?? [])];
  };
  const passFile = async (from: Engine, to: Engine) =>
    to.importText(from.exportFile()?.text ?? "", { withoutRestorePoint: true });

  it("gives no revision number twice, a restore point and another device between", async () => {
    const { engine: here } = await engineWith();
    await here.makeRestorePoint();
    const [point] = (await here.restorePoints()) ?? [];
    const first = await here.revise(exclude(sessions[3].id));
    const elsewhere = holding([], { meta: { ...holding([]).meta, device: THERE } });
    const { engine: there } = await engineWith(undefined, elsewhere);
    await passFile(here, there);
    expect(await here.useRestorePoint(point.id)).toBe("restored");
    expect(read(here)[1]).toEqual([]);
    const second = await here.revise({ kind: "move", sessions: [sessions[5].id], appId: 8 });
    expect(numberOf(second)).toBeGreaterThan(numberOf(first));
    const third = await here.revise({ kind: "undo", revision: second.ok ? second.revision : "" });
    expect(numberOf(third)).toBeGreaterThan(numberOf(second));
    await passFile(here, there);
    await passFile(there, here);
    expect(read(there)).toEqual(read(here));
    expect(read(here)[1]).toEqual([`${sessions[3].id} ${sessions[3].appId}`]);
  });

  it("goes on from the number kept with the revisions when the meta comes back older", async () => {
    const { engine, kv } = await engineWith();
    const first = await engine.revise(exclude(sessions[3].id));
    await engine.removeForGood([sessions[3].id], { withoutRestorePoint: true });
    expect(kv.dump().revisions).toMatchObject({ list: [], next: numberOf(first) + 1 });
    const back = await engineWith(undefined, { ...kv.dump(), meta: holding([]).meta });
    const next = await back.engine.revise(exclude(sessions[4].id));
    expect(numberOf(next)).toBeGreaterThan(numberOf(first));
  });

  it("goes on past the numbers a file says it gave", async () => {
    const { engine } = await engineWith();
    const file = JSON.parse(engine.exportFile()?.text ?? "");
    const lost = { id: `${HERE}/r5000`, at: file.exportedAt, ...exclude(`${HERE}/1@7000`) };
    const text = JSON.stringify({ ...file, revisions: [lost] });
    expect(await engine.importText(text, { withoutRestorePoint: true })).not.toHaveProperty(
      "revised",
    );
    expect(numberOf(await engine.revise(exclude(sessions[6].id)))).toBeGreaterThan(7000);
  });

  it.each(SEEDS.slice(0, 20))("seed %i: gives each revision number once", async (seed) => {
    const { engine } = await engineWith();
    const next = rng(seed);
    const given: string[] = [];
    for (let n = 0; n < 40; n++) given.push(...(await actAtRandom(engine, next)));
    expect(given.length).toBeGreaterThan(10);
    expect(new Set(given).size).toBe(given.length);
    const numbers = given.map((id) => Number(id.split("/r")[1]));
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
  });

  it("takes a correction back", async () => {
    const { engine } = await engineWith();
    const [{ id, activeMs }] = sessions;
    await engine.correct(id, MINUTE);
    const { revision } = engine.state.get();
    expect(await engine.uncorrect(id)).toBe(true);
    expect(engine.state.get().revision).toBeGreaterThan(revision);
    expect(engine.historyView()?.view.sessions[0].activeMs).toBe(activeMs);
    expect(await engine.uncorrect(id)).toBe(false);
  });

  it("publishes a later correction a file brings", async () => {
    const [{ engine }, there] = [await engineWith(), await engineWith()];
    await there.engine.correct(sessions[0].id, MINUTE);
    const { revision } = engine.state.get();
    expect(await engine.importText(there.engine.exportFile()?.text ?? "")).toMatchObject({
      sessions: 0,
      revised: 1,
    });
    expect(engine.state.get().revision).toBeGreaterThan(revision);
  });

  it("answers nothing before the history opens, nor from an edition in line", async () => {
    const { clock, scheduler } = manualTime();
    const kv = memoryKeyValue();
    const closed = createEngine({ kv, storage: "memory", source: null, clock, scheduler });
    expect(await closed.revise(exclude("1@1"))).toEqual({ ok: false, reason: "unknown" });
    expect(closed.previewRevision(exclude("1@1"))).toBeNull();
    expect([await closed.removeForGood(["1@1"]), await closed.uncorrect("1@1")]).toEqual([
      false,
      false,
    ]);
    const [first, second] = [(await engineWith()).engine, (await engineWith()).engine];
    const channel = {};
    sharedEngine(first, channel, "first").follow({ held: true });
    const { engine } = sharedEngine(second, channel, "second");
    const [{ id }] = sessions;
    const refused = { ok: false, reason: "read-only" };
    expect(await engine.revise(exclude(id))).toEqual(refused);
    expect(engine.previewRevision(exclude(id))).toEqual(refused);
    expect([await engine.removeForGood([id]), await engine.uncorrect(id)]).toEqual([false, false]);
  });
});

describe("Deck Shelves and the page", () => {
  it("count the same with every kind of change", async () => {
    const { engine } = await engineWith();
    const id = (n: number) => sessions[n].id;
    const added = { start: T0 - 5 * HOUR, end: T0 - 4 * HOUR, activeMs: 40 * MINUTE };
    await engine.revise(exclude(id(0), id(1)));
    await engine.revise({ kind: "move", sessions: [id(2)], appId: 8 });
    await engine.revise({ kind: "times", session: id(3), activeMs: MINUTE });
    const cut = Math.round((sessions[4].start + sessions[4].end) / 2);
    await engine.revise({ kind: "split", session: id(4), cut });
    await engine.revise({ kind: "add", appId: 9, ...added });
    expect(engine.historyView()?.view.revised?.revisions).toHaveLength(5);
    const page = month30(engine);
    const [count, time] = await historyProvider(engine).resolve(
      {
        metrics: ["quicklayer.sessions", "quicklayer.activeTime"],
        from: T0 - 29.5 * DAY,
        to: T0 + DAY / 2,
        timeZone: "UTC",
        scope: "device",
      } as never,
      new AbortController().signal,
    );
    expect([count.value, time.value]).toEqual([page.sessions, Math.round(page.activeMs / MINUTE)]);
    expect(page.sessions).toBe(sessions.length);
  });
});

it("keeps a history that is not revised as an earlier build wrote it", async () => {
  const { engine, kv } = await engineWith(undefined, holding([played("1@5", T0 - DAY)]));
  await engine.correct("1@5", 5 * MINUTE);
  await engine.dispose();
  expect(kv.dump().meta).toMatchObject({ schema: 2, device: HERE });
  expect(kv.dump()).not.toHaveProperty("revisions");
});
