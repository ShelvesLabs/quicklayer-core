import { describe, expect, it, vi } from "vitest";
import { leasedSource, sharedLease } from "../../src/capture/lease";
import { type SharedEngine, sharedEngine } from "../../src/capture/shared-engine";
import { type CaptureSource, createEngine, type Engine } from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import { SCENARIOS } from "../../src/testing/scenarios";
import { createSyntheticSource, seedHistory } from "../../src/testing/synthetic";
import { manualTime } from "../../src/testing/time";
import { flush } from "../helpers";

const WEEK = SCENARIOS["week-of-play"];
const quiet: CaptureSource = { id: "quiet", start: () => ({ stop: () => undefined }) };

/** An edition on the channel: the first to start holds the capture. */
async function edition(
  channel: object,
  owner: string,
  played: boolean,
  onEngine?: (engine: Engine) => void,
): Promise<SharedEngine> {
  const time = manualTime();
  let shared: SharedEngine | null = null;
  const source = leasedSource(
    played ? createSyntheticSource(WEEK, time) : quiet,
    sharedLease(channel),
    owner,
    (state) => shared?.follow(state),
  );
  const engine = createEngine({
    kv: memoryKeyValue(),
    storage: "memory",
    source,
    clock: time.clock,
    scheduler: time.scheduler,
    ...(played && { beforeCapture: (h, now) => seedHistory(h, WEEK, now) }),
  });
  onEngine?.(engine);
  shared = sharedEngine(engine, channel, owner);
  await engine.start();
  await flush();
  return shared;
}

const closed = (shared: SharedEngine) =>
  shared.engine.historyView()?.view.sessions.filter((s) => s.endReason !== "open").length ?? 0;

describe("the engine shared over the lease", () => {
  it("lets an edition without the capture draw the holder's history, read only", async () => {
    const channel = {};
    const holder = await edition(channel, "hub", true);
    const other = await edition(channel, "loader", false);
    expect(other.engine.state.get().sessions30).toBe(holder.engine.state.get().sessions30);
    expect(other.engine.rankNow()).toEqual(holder.engine.rankNow());
    expect(other.engine.summary("week")).toEqual(holder.engine.summary("week"));
    expect(other.engine.exportFile()?.text).toBe(holder.engine.exportFile()?.text);

    expect(await other.engine.purge()).toBe(false);
    expect(await other.engine.importText(holder.engine.exportFile()?.text ?? "")).toBe("read-only");
    expect(await other.engine.correct("any", 1000)).toBe(false);
    expect(await other.engine.backupFile()).toBeNull();
    expect(holder.engine.state.get().sessions30).toBeGreaterThan(0);
  });

  it("reads the holder's history for the account the reader picked", async () => {
    const channel = {};
    let own: Engine | null = null;
    await edition(channel, "hub", true, (engine) => {
      own = engine;
    });
    const other = await edition(channel, "loader", false);
    if (!own) throw new Error("the holder has no engine");
    const summary = vi.spyOn(own as Engine, "summary");
    const detail = vi.spyOn(own as Engine, "detail");

    other.engine.summary("month", "signed-in");
    other.engine.detail(42, "month", "signed-in");

    expect(summary).toHaveBeenCalledWith("month", "signed-in");
    expect(detail).toHaveBeenCalledWith(42, "month", "signed-in");
  });

  it("lists the holder's accounts and keeps the reader's choice in the holder's history", async () => {
    const channel = {};
    let own: Engine | null = null;
    await edition(channel, "hub", true, (engine) => {
      own = engine;
    });
    const other = await edition(channel, "loader", false);
    if (!own) throw new Error("the holder has no engine");
    const accounts = vi.spyOn(own as Engine, "accounts");

    other.engine.accounts();
    await other.engine.chooseScope("device");

    expect(accounts).toHaveBeenCalled();
    expect((own as Engine).state.get().scope).toBe("device");
    expect(other.engine.state.get().scope).toBe("device");
  });

  it("takes over with the holder's export when the holder leaves", async () => {
    const channel = {};
    const holder = await edition(channel, "hub", true);
    const other = await edition(channel, "loader", false);
    const recorded = closed(holder);
    const open = holder.engine.historyView()?.view.open.length ?? 0;
    let told = 0;
    other.engine.state.subscribe(() => told++);

    holder.handOver();
    await holder.engine.dispose();
    await flush();

    expect(told).toBeGreaterThan(0);
    expect(closed(other)).toBe(recorded + open);
    expect(await other.engine.purge()).toBe(true);
    expect(other.engine.state.get().sessions30).toBe(0);
  });

  it("imports nothing it handed over itself, when it is loaded again", async () => {
    const channel = {};
    const first = await edition(channel, "hub", true);
    first.handOver();
    await first.engine.dispose();
    const again = await edition(channel, "hub", false);
    expect(closed(again)).toBe(0);
  });

  it("draws its own history while nobody publishes one", async () => {
    const channel = {};
    sharedLease(channel).acquire("older", () => {});
    const shared = await edition(channel, "loader", true);
    expect(shared.engine.state.get().sessions30).toBeGreaterThan(0);
    expect(await shared.engine.purge()).toBe(true);
  });
});
