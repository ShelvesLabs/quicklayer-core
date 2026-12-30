// What the edition holding the capture shows the others in the client: its engine, read only, so
// they draw the same history instead of their own stalled one. When it leaves it hands its export
// over, and the next holder imports it the usual way, which never counts twice.
import type { Engine, EngineState } from "../engine/engine";
import type { Store } from "../shared/store";
import type { LeaseState } from "./lease";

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
const HANDOVER = Symbol.for("quicklayer.handover.v1");

interface Published {
  readonly owner: string;
  readonly view: EngineView;
}

interface Handover {
  readonly from: string;
  readonly text: string;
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
   *  the capture. Changes go only to this edition's own history, and only while it holds it. */
  readonly engine: Engine;
  /** Follows the lease: publishes the engine while held, and on taking over imports what the
   *  holder before handed over. */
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
export function sharedEngine(own: Engine, channel: object, owner: string): SharedEngine {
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
    const handed = read<Handover>(channel, HANDOVER);
    write(channel, HANDOVER, undefined);
    if (handed && handed.from !== owner) void own.importText(handed.text);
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
    setPaused: async (paused) => (writable() ? own.setPaused(paused) : undefined),
    purge: async (options) => writable() && own.purge(options),
    dispose: async () => {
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
      if (!held) return;
      const file = own.exportFile();
      if (file) write(channel, HANDOVER, { from: owner, text: file.text } satisfies Handover);
      unpublish();
    },
  };
}
