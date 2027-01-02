// Two editions side by side in one client, over the same games.
import type { LeaseState } from "../../src/capture/lease";
import { leasedEngine } from "../../src/capture/shared-engine";
import {
  type AccountSource,
  type CaptureSink,
  type CaptureSource,
  createEngine,
  type Engine,
} from "../../src/engine/engine";
import { memoryKeyValue } from "../../src/platform";
import { MINUTE } from "../../src/shared/time";
import { manualTime } from "../../src/testing/time";
import { flush } from "../helpers";

let time = manualTime();
/** A fresh clock for the next editions. */
export const newTime = () => {
  time = manualTime();
  return time;
};

/** The client both editions read: the games open in it, and since when where it tells. */
export function client(dated: boolean) {
  const open = new Map<number, number>();
  const heard = new Set<CaptureSink>();
  let starts = 0;
  const running = (sink: CaptureSink, appId: number, since: number) => {
    const start = { kind: "app.start", appId, name: `G${appId}` } as const;
    if (dated) sink(start, since);
    else sink({ ...start, snapshot: true });
  };
  const source: CaptureSource = {
    id: "client",
    start(sink) {
      heard.add(sink);
      starts++;
      for (const [appId, since] of open) running(sink, appId, since);
      return { stop: () => void heard.delete(sink) };
    },
  };
  const tell = (signal: Parameters<CaptureSink>[0]) => {
    for (const sink of [...heard]) sink(signal);
    return flush();
  };
  return {
    source,
    recording: () => heard.size,
    starts: () => starts,
    play(appId: number) {
      open.set(appId, time.clock.now());
      return tell({ kind: "app.start", appId, name: `G${appId}` });
    },
    close(appId: number) {
      open.delete(appId);
      return tell({ kind: "app.stop", appId });
    },
  };
}

export const pass = async (minutes: number) => {
  for (let i = 0; i < minutes; i++) {
    time.advance(MINUTE);
    for (let turn = 0; turn < 100; turn++) await Promise.resolve();
  }
  await flush();
};

const minutes = (read: ReturnType<Engine["historyView"]> = null) =>
  (read?.view.sessions ?? []).map((s) => [s.appId, s.activeMs / MINUTE]);

export type Kv = ReturnType<typeof memoryKeyValue>;

/** An edition over its own storage; the hub's leads. */
export async function edition(
  channel: object,
  owner: "hub" | "loader",
  source: CaptureSource,
  kv: Kv = memoryKeyValue(),
  account?: AccountSource,
) {
  let own: Engine | null = null;
  const { shared, lease } = leasedEngine({
    channel,
    owner,
    leads: owner === "hub",
    source,
    scheduler: time.scheduler,
    make: (leased) => {
      own = createEngine({
        kv,
        storage: "memory",
        source: leased,
        account,
        clock: time.clock,
        scheduler: time.scheduler,
      });
      return own;
    },
  });
  await shared.engine.start();
  await flush();
  return {
    kv,
    engine: shared.engine,
    /** The sessions of its own history, whichever it shows. */
    kept: () => minutes(own?.historyView()),
    /** Its own engine, whichever it shows. */
    own: () => own as unknown as Engine,
    spans: () => (own?.historyView()?.view.sessions ?? []).map(({ start, end }) => [start, end]),
    state: () => lease.get().state as LeaseState,
    /** Goes without a word, as with the client closing. */
    async drop() {
      await shared.engine.dispose();
      await flush();
    },
    async leave() {
      shared.handOver();
      await shared.engine.dispose();
      await flush();
    },
  };
}

export type Edition = Awaited<ReturnType<typeof edition>>;

/** Each finished session an edition shows, as its game and its minutes. */
export const sessions = ({ engine }: Edition) => minutes(engine.historyView());

/** The same numbers for a seed, each below what is asked. */
export function numbers(seed: number) {
  let n = seed;
  return (below: number) => {
    n = (Math.imul(n, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((n / 2 ** 32) * below);
  };
}

export const held = (...editions: Edition[]) => editions.map((e) => e.state().held);

export async function played(on: ReturnType<typeof client>, appId: number, minutes: number) {
  await on.play(appId);
  await pass(minutes);
  await on.close(appId);
}
