import { describe, expect, it } from "vitest";
import { createEngine, type AccountSource } from "../../src/engine/engine";
import type { CaptureSink, CaptureSource } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { flush } from "../helpers";
import { manualTime, T0 } from "../helpers";

const ACCOUNT_A = "a".repeat(32);
const ACCOUNT_B = "b".repeat(32);
const TODAY = Math.floor(T0 / DAY);

function manualSource() {
  let sink: CaptureSink | null = null;
  const source: CaptureSource = {
    id: "manual",
    start(s) {
      sink = s;
      return {
        stop: () => {
          sink = null;
        },
      };
    },
  };
  return { source, emit: (...args: Parameters<CaptureSink>) => sink?.(...args) };
}

function fakeAccount(initial: string | null) {
  let id = initial;
  const listeners = new Set<(id: string | null) => void>();
  const account: AccountSource = {
    current: () => id,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    account,
    set(next: string | null) {
      id = next;
      for (const l of listeners) l(next);
    },
    get listeners() {
      return listeners.size;
    },
  };
}

async function booted(account?: AccountSource) {
  const time = manualTime(T0 - 3 * DAY);
  const src = manualSource();
  const engine = createEngine({
    kv: memoryKeyValue(),
    storage: "memory",
    clock: time.clock,
    scheduler: time.scheduler,
    source: src.source,
    account,
  });
  await engine.start();
  return { time, src, engine };
}

/** Plays `minutes` of `appId` now, then moves on to `gap` after its stop. */
async function play(
  ctx: Awaited<ReturnType<typeof booted>>,
  appId: number,
  minutes: number,
  gap = HOUR,
) {
  ctx.src.emit({ kind: "app.start", appId, name: `Game ${appId}` });
  ctx.src.emit({ kind: "idle", state: "active" });
  await flush();
  ctx.time.advance(minutes * MINUTE);
  ctx.src.emit({ kind: "app.stop", appId });
  await flush();
  ctx.time.advance(gap);
}

describe("a game's detail", () => {
  it("lists the game's sessions newest first with their facts", async () => {
    const ctx = await booted();
    await play(ctx, 1, 40);
    await play(ctx, 2, 20);
    await play(ctx, 1, 30, DAY);
    const detail = ctx.engine.detail(1, "week");
    expect(detail.sessions.map((s) => s.activeMs / MINUTE)).toEqual([30, 40]);
    expect(detail.game).toMatchObject({ sessions: 2, activeMs: 70 * MINUTE });
    expect(detail.device).toMatch(/^[0-9a-f]{32}$/);
    expect(ctx.engine.detail(3, "week")).toMatchObject({ sessions: [], daily: [], game: null });
    await ctx.engine.dispose();
  });

  it("answers a range, clamped to the horizon and today, its ends in order", async () => {
    const ctx = await booted();
    await play(ctx, 1, 40, 3 * DAY);
    const today = ctx.engine.today();
    expect(today).toBe(TODAY);
    const range = ctx.engine.summary({ from: today, to: today - 5 });
    expect(range).toMatchObject({ period: "range", sessions: 1, activeMs: 40 * MINUTE });
    expect(ctx.engine.summary({ from: today - 2, to: today }).sessions).toBe(0);
    const wide = ctx.engine.summary({ from: today - 5000, to: today + 10 });
    expect(wide.from).toBe((today - 729) * DAY);
    expect(wide.to).toBe(ctx.time.clock.now());
    await ctx.engine.dispose();
  });
});

describe("corrections through the engine", () => {
  it("accepts a closed session, publishes a revision and changes the totals", async () => {
    const ctx = await booted();
    await play(ctx, 1, 40);
    const [session] = ctx.engine.detail(1, "week").sessions;
    const revision = ctx.engine.state.get().revision;
    expect(await ctx.engine.correct(session.id, 25 * MINUTE)).toBe(true);
    expect(ctx.engine.state.get().revision).toBeGreaterThan(revision);
    expect(ctx.engine.summary("week").activeMs).toBe(25 * MINUTE);
    expect(ctx.engine.detail(1, "week").sessions[0].corrected?.observedMs).toBe(40 * MINUTE);
    await ctx.engine.dispose();
  });

  it("refuses the running session", async () => {
    const ctx = await booted();
    ctx.src.emit({ kind: "app.start", appId: 1 });
    await flush();
    ctx.time.advance(30 * MINUTE);
    const [running] = ctx.engine.detail(1, "today").sessions;
    expect(running.endReason).toBe("open");
    expect(await ctx.engine.correct(running.id, 10 * MINUTE)).toBe(false);
    await ctx.engine.dispose();
  });
});

describe("accounts", () => {
  it("records the account at start and on change, onto each session", async () => {
    const fake = fakeAccount(ACCOUNT_A);
    const ctx = await booted(fake.account);
    expect(ctx.engine.state.get().account).toBe(ACCOUNT_A);
    await play(ctx, 1, 40);
    fake.set(ACCOUNT_B);
    await play(ctx, 1, 30);
    fake.set("not-an-id");
    await play(ctx, 1, 20);
    expect(ctx.engine.detail(1, "week").sessions.map((s) => s.account)).toEqual([
      undefined,
      ACCOUNT_B,
      ACCOUNT_A,
    ]);
    expect(ctx.engine.state.get().account).toBeNull();
    await ctx.engine.dispose();
  });

  it("counts the account signed in now or every account on the device", async () => {
    const fake = fakeAccount(ACCOUNT_A);
    const ctx = await booted(fake.account);
    await play(ctx, 1, 40);
    fake.set(ACCOUNT_B);
    await play(ctx, 2, 30);
    const games = (scope?: "signed-in" | "device") =>
      ctx.engine.summary("week", scope).games.map((g) => g.appId);
    expect(games()).toEqual([1, 2]);
    expect(games("device")).toEqual([1, 2]);
    expect(games("signed-in")).toEqual([2]);
    expect(ctx.engine.detail(1, "week", "signed-in").sessions).toEqual([]);
    fake.set(ACCOUNT_A);
    expect(games("signed-in")).toEqual([1]);
    expect(ctx.engine.detail(1, "week", "signed-in").sessions).toHaveLength(1);
    await ctx.engine.dispose();
  });

  it("ranks the cards from the account signed in now and the play kept with none", async () => {
    const fake = fakeAccount(ACCOUNT_A);
    const ctx = await booted(fake.account);
    const twice = async (appId: number) => {
      await play(ctx, appId, 40);
      await play(ctx, appId, 40);
    };
    await twice(1);
    fake.set(ACCOUNT_B);
    await twice(2);
    fake.set("not-an-id");
    await twice(3);
    const cards = () =>
      ctx.engine
        .rankNow()
        .cards.map((c) => c.appId)
        .sort();
    expect(cards()).toEqual([1, 2, 3]);
    fake.set(ACCOUNT_A);
    expect(cards()).toEqual([1, 3]);
    fake.set(ACCOUNT_B);
    expect(cards()).toEqual([2, 3]);
    await ctx.engine.dispose();
  });

  it("records none without the member", async () => {
    const ctx = await booted();
    await play(ctx, 1, 40);
    expect(ctx.engine.detail(1, "week").sessions[0].account).toBeUndefined();
    await ctx.engine.dispose();
  });

  it("follows the account while paused, and until disposal", async () => {
    const fake = fakeAccount(ACCOUNT_A);
    const ctx = await booted(fake.account);
    expect(fake.listeners).toBe(1);
    await ctx.engine.setPaused(true);
    expect(fake.listeners).toBe(1);
    await ctx.engine.setPaused(false);
    expect(fake.listeners).toBe(1);
    await ctx.engine.dispose();
    expect(fake.listeners).toBe(0);
  });
});

describe("the read model", () => {
  it("counts only the sessions of the last 30 days", async () => {
    const ctx = await booted();
    await play(ctx, 1, 40, 40 * DAY);
    await play(ctx, 2, 40);
    expect(ctx.engine.state.get().sessions30).toBe(1);
    await ctx.engine.dispose();
  });
});
