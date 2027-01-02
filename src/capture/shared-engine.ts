// What the edition holding the capture shows the others in the client: its engine, read only, so
// they draw the same history instead of their own stalled one. Each brings what it lacks of the
// others' as they meet, and when one leaves it hands its own over to the next holder.
import type {
  CaptureSource,
  Engine,
  EngineState,
  HandedHistory,
  Scheduler,
} from "../engine/engine";
import { systemScheduler } from "../platform";
import { createStore, type Store } from "../shared/store";
import { jointHistory } from "./joint-history";
import { type LeaseHandle, leasedSource, type LeaseState, sharedLease } from "./lease";

/** The holder's engine as the editions in line read it. */
export type EngineView = Pick<
  Engine,
  | "state"
  | "rankNow"
  | "current"
  | "today"
  | "summary"
  | "detail"
  | "accounts"
  | "chooseScope"
  | "historyView"
  | "exportFile"
>;

// Like the lease's, these keys name the records' shapes: a change to either takes a new key.
const VIEW = Symbol.for("quicklayer.engine-view.v2");
const HANDOVER = Symbol.for("quicklayer.handover.v2");
// What an edition older than the joint histories reads and leaves: a file alone. It adds whatever
// it finds to its own, so the part of a game still open never goes there.
const HANDOVER_FILE = Symbol.for("quicklayer.handover.v1");

interface Published {
  readonly owner: string;
  readonly view: EngineView;
}

interface Handover extends HandedHistory {
  readonly from: string;
}

const read = <T>(channel: object, key: symbol) => Reflect.get(channel, key) as T | undefined;

function write(channel: object, key: symbol, value: unknown): void {
  Object.defineProperty(channel, key, { value, configurable: true, writable: true });
}

function viewOf(engine: Engine): EngineView {
  return {
    state: engine.state,
    rankNow: () => engine.rankNow(),
    current: () => engine.current(),
    today: () => engine.today(),
    summary: (span, scope) => engine.summary(span, scope),
    detail: (appId, span, scope) => engine.detail(appId, span, scope),
    accounts: () => engine.accounts(),
    chooseScope: (scope) => engine.chooseScope(scope),
    historyView: () => engine.historyView(),
    exportFile: () => engine.exportFile(),
  };
}

/** Leaves the history for the next holder, with what was played of a game still open: no one
 *  records the rest of it in its session. */
function leaveFor(channel: object, from: string, engine: Engine): void {
  const history = engine.handed({ open: true });
  const file = engine.exportFile();
  if (!history || !file) return;
  write(channel, HANDOVER, { ...history, from } satisfies Handover);
  write(channel, HANDOVER_FILE, { text: file.text, from } satisfies Handover);
}

/** What the editions that left handed over, once. */
function takeLeft(channel: object, owner: string): Handover[] {
  const [whole, file] = [HANDOVER, HANDOVER_FILE].map((key) => read<Handover>(channel, key));
  write(channel, HANDOVER, undefined);
  write(channel, HANDOVER_FILE, undefined);
  const older = file?.from === whole?.from ? undefined : file;
  return [whole, older].filter((left) => left !== undefined && left.from !== owner) as Handover[];
}

/** A store that reads whichever store `pick` answers, and tells its listeners when that changes. */
function followingStore<T>(pick: () => Store<T>) {
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of Array.from(listeners)) listener();
  };
  let inner = pick().subscribe(tell);
  const store: Store<T> = {
    get: () => pick().get(),
    set: (patch) => pick().set(patch),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    clear: () => listeners.clear(),
    listeners: () => listeners.size,
  };
  const switched = () => {
    inner();
    inner = pick().subscribe(tell);
    tell();
  };
  return { store, switched, stop: () => inner() };
}

/** The engine an edition draws over a lease, and the two calls that follow it. */
export interface SharedEngine {
  /** What the views draw: this edition's engine, or the holder's, read only, while another holds
   *  the capture. Changes go only to this edition's own history, and only while it holds it;
   *  pausing and resuming go to every edition, from any. */
  readonly engine: Engine;
  /** Follows the lease: publishes the engine while held, and on taking over brings what the holder
   *  before handed over and what the others have. */
  follow(state: LeaseState): void;
  /** Leaves this edition's export for the next holder and stops publishing. Call it before the
   *  engine's `dispose`, which gives the lease up. */
  handOver(): void;
}

/**
 * The engine shared over the lease's channel, so an edition without the capture draws the
 * holder's history.
 *
 * @example
 * const shared = sharedEngine(engine, globalThis, "my-edition");
 * const handle = lease.acquire("my-edition", (state) => shared.follow(state));
 * // the views draw shared.engine
 */
export function sharedEngine(
  own: Engine,
  channel: object,
  owner: string,
  scheduler: Scheduler = systemScheduler,
): SharedEngine {
  const joint = jointHistory(own, channel, owner, scheduler);
  let held = false;
  const holder = (): EngineView | null => {
    if (held) return null;
    const published = read<Published>(channel, VIEW);
    return published && published.owner !== owner ? published.view : null;
  };
  const reading = (): EngineView => holder() ?? own;
  const writable = () => holder() === null;
  const state = followingStore<EngineState>(() => reading().state);

  const takeOver = () => {
    write(channel, VIEW, { owner, view: viewOf(own) } satisfies Published);
    for (const left of takeLeft(channel, owner)) joint.takeLeft(left);
    joint.take();
  };
  const unpublish = () => {
    if (read<Published>(channel, VIEW)?.owner === owner) write(channel, VIEW, undefined);
  };

  const engine: Engine = {
    ...own,
    state: state.store,
    rankNow: () => reading().rankNow(),
    current: () => reading().current(),
    today: () => reading().today(),
    summary: (span, scope) => reading().summary(span, scope),
    detail: (appId, span, scope) => reading().detail(appId, span, scope),
    accounts: () => reading().accounts(),
    // Whose play the page shows is the page's own setting, kept with the history it draws.
    chooseScope: (scope) => reading().chooseScope(scope),
    historyView: () => reading().historyView(),
    exportFile: () => reading().exportFile(),
    correct: async (id, ms) => writable() && own.correct(id, ms),
    uncorrect: async (id) => writable() && own.uncorrect(id),
    revise: async (change, options) =>
      writable() ? own.revise(change, options) : { ok: false, reason: "read-only" },
    previewRevision: (change) =>
      writable() ? own.previewRevision(change) : { ok: false, reason: "read-only" },
    removeForGood: async (ids, options) => writable() && own.removeForGood(ids, options),
    setGameState: async (appId, state, account) =>
      writable() && own.setGameState(appId, state, account),
    setNote: async (of, text) => writable() && own.setNote(of, text),
    importText: async (text, options) => (writable() ? own.importText(text, options) : "read-only"),
    backupFile: async () => (writable() ? own.backupFile() : null),
    restoreBackup: async (text, options) =>
      writable() ? own.restoreBackup(text, options) : "read-only",
    makeRestorePoint: async () => writable() && own.makeRestorePoint(),
    useRestorePoint: async (id, options) =>
      writable() ? own.useRestorePoint(id, options) : "unreadable",
    setPaused: async (paused, chosenAt) => {
      await own.setPaused(paused, chosenAt);
      await joint.setPause({ paused, at: own.state.get().pausedAt });
    },
    purge: async (options) => {
      const purged = writable() && (await own.purge(options));
      if (purged) await joint.purge(own.state.get().deletedAt);
      return purged;
    },
    dispose: async () => {
      joint.leave();
      state.stop();
      await own.dispose();
    },
  };

  return {
    engine,
    follow(next) {
      held = next.held;
      if (held) takeOver();
      else unpublish();
      state.switched();
    },
    handOver() {
      joint.leave();
      if (!held) return;
      leaveFor(channel, owner, own);
      unpublish();
    },
  };
}

/**
 * What {@link leasedEngine} needs.
 * @since 0.3.0
 */
export interface LeasedEngineOptions {
  /** Where the editions in the client meet; the client's global object. */
  readonly channel: object;
  /** How this edition names itself to the others. */
  readonly owner: string;
  /** Whether it comes before the others, whoever came first. */
  readonly leads?: boolean;
  /** The capture to record from while it holds the lease; null for none. */
  readonly source: CaptureSource | null;
  readonly scheduler: Scheduler;
  /** Makes the engine over the source, which starts only while the lease is held. */
  readonly make: (source: CaptureSource | null) => Engine;
}

/**
 * An engine that records only while this edition holds the capture, and draws the holder's history
 * while another does. Pausing one pauses them all, until the user resumes any of them; paused, each
 * keeps its place in the line, so an edition older than that does not record in its place.
 * @since 0.3.0
 *
 * @example
 * const { shared, lease } = leasedEngine({
 *   channel: globalThis,
 *   owner: "my-edition",
 *   source,
 *   scheduler,
 *   make: (leased) =>
 *     createEngine({ kv, storage: "persistent", source: leased, clock, scheduler }),
 * });
 */
export function leasedEngine(options: LeasedEngineOptions): {
  readonly shared: SharedEngine;
  readonly lease: Store<{ readonly state: LeaseState | null }>;
} {
  const { channel, owner, leads, source, scheduler } = options;
  const line = sharedLease(channel);
  const lease = createStore<{ readonly state: LeaseState | null }>({ state: null });
  let follow: SharedEngine["follow"] = () => undefined;
  const told = (state: LeaseState) => {
    follow(state);
    lease.set({ state });
  };
  const made = options.make(
    source && leasedSource(source, line, owner, told, { leads, scheduler }),
  );
  // Paused, the source asks for nothing: this place in the line is kept for it. Resumed, the source
  // asks again under the same name and takes the place over.
  let kept: LeaseHandle | null = null;
  const keep = () => {
    if (source) kept ??= line.acquire(owner, told, { leads });
  };
  const own: Engine = {
    ...made,
    async start() {
      await made.start();
      if (made.state.get().paused) keep();
    },
    async setPaused(paused, at) {
      if (paused) keep();
      else kept = null;
      await made.setPaused(paused, at);
    },
    async dispose() {
      kept?.release();
      await made.dispose();
    },
  };
  const shared = sharedEngine(own, channel, owner, scheduler);
  follow = shared.follow;
  return { lease, shared };
}
