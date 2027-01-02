// The editions' histories side by side: each keeps its own, and brings from the others what it
// lacks as they meet and as the capture passes on, so the one in use shows it whole. Pausing,
// resuming and deleting reach them all.
import type { Engine, EngineState, HandedHistory, Scheduler } from "../engine/engine";
import { MINUTE } from "../shared/time";

// By then a session cut short goes on no more.
const AGAIN_MS = 10 * MINUTE;

/** A history to bring from. */
interface Given {
  /** Changes with the history. */
  version(): string;
  history(): HandedHistory | null;
}

interface Pause {
  readonly paused: boolean;
  /** When the user chose it. */
  readonly at: number;
}

interface Kept extends Given {
  readonly owner: string;
  /** Another edition has its history ready, or knows its account now. */
  came(from: Kept): void;
  pause(): Pause;
  setPause(pause: Pause): Promise<void>;
  purge(at: number): Promise<unknown>;
}

// As the lease's: a change to the record's shape takes a new key.
const RECORD = Symbol.for("quicklayer.histories.v1");
// The last pause choice, for an edition that comes once the one it was made in has left.
const PAUSE = Symbol.for("quicklayer.pause.v1");

function recordOn(channel: object): Kept[] {
  const found = Reflect.get(channel, RECORD) as Kept[] | undefined;
  if (found) return found;
  const made: Kept[] = [];
  Object.defineProperty(channel, RECORD, { value: made, configurable: true });
  return made;
}

/** An edition's history among the others'. */
export interface JointHistory {
  /** Brings what the others have and this one lacks. */
  take(): void;
  /** Brings what an edition that left handed over. */
  takeLeft(history: HandedHistory): void;
  /** Pauses or resumes the others too. */
  setPause(pause: Pause): Promise<void>;
  /** Deletes the others too: what is deleted in one does not come back from another. */
  purge(at: number): Promise<void>;
  leave(): void;
}

// The engine reports what fails; what it could not write is still owed.
const reported = () => false;

/** Whether the first choice stands over the second: the later one, or a pause when neither is. */
const stands = (a: Pause, b: Pause) => a.at > b.at || (a.at === b.at && a.paused && !b.paused);

/** One choice for them all: the last of this edition's and the ones made before it came. */
async function agree(channel: object, own: Kept, others: readonly Kept[]): Promise<void> {
  const mine = own.pause();
  const last = (Reflect.get(channel, PAUSE) as Pause | undefined) ?? mine;
  const pause = stands(mine, last) ? mine : last;
  keepPause(channel, pause);
  const behind = [own, ...others].filter((kept) => stands(pause, kept.pause()));
  await Promise.all(behind.map((kept) => kept.setPause(pause).catch(reported)));
}

function keepPause(channel: object, pause: Pause): void {
  Object.defineProperty(channel, PAUSE, { value: pause, configurable: true });
}

/** Brings histories into the engine's, each once per version, and again what had to stay out. */
function bringing(engine: Engine, scheduler: Scheduler) {
  const taken = new WeakMap<Given, string>();
  const owed = new Set<Given>();
  let timer: unknown = null;
  const again = () => {
    timer = null;
    for (const given of [...owed]) void join(given);
  };
  const join = async (given: Given) => {
    const history = given.history();
    const isWhole = !history || (await engine.join(history).catch(reported));
    if (isWhole) owed.delete(given);
    else owed.add(given);
    if (owed.size > 0) timer ??= scheduler.setTimeout(again, AGAIN_MS);
  };
  return {
    bring(given: Given) {
      const version = `${engine.state.get().account}/${given.version()}`;
      if (taken.get(given) === version) return;
      taken.set(given, version);
      void join(given);
    },
    stop() {
      scheduler.clearTimeout(timer);
      owed.clear();
    },
  };
}

/** Joins the others once the engine's history is open. */
export function jointHistory(
  engine: Engine,
  channel: object,
  owner: string,
  scheduler: Scheduler,
): JointHistory {
  const record = recordOn(channel);
  const { bring, stop } = bringing(engine, scheduler);
  const left: Given[] = [];
  let account: string | null = null;
  let isIn = false;
  const others = () => record.filter((kept) => kept.owner !== owner);
  const own: Kept = {
    owner,
    version: () => `${engine.state.get().account}/${engine.state.get().revision}`,
    history: () => engine.handed(),
    came: bring,
    pause: () => ({ paused: engine.state.get().paused, at: engine.state.get().pausedAt }),
    setPause: ({ paused, at }) => engine.setPaused(paused, at),
    purge: (at) => engine.purge({ withoutRestorePoint: true, at }),
  };
  const meet = () => {
    for (const given of [...others(), ...left]) bring(given);
    for (const other of others()) other.came(own);
  };
  const enter = () => {
    isIn = true;
    // The same edition loaded again takes the place of a copy that went without leaving.
    record.splice(0, record.length, ...others(), own);
    void agree(channel, own, others()).then(meet);
  };
  const isSettled = ({ ready, account: known }: EngineState) =>
    !ready || (isIn && known === account);
  const follow = () => {
    const state = engine.state.get();
    if (isSettled(state)) return;
    account = state.account;
    if (!isIn) enter();
    meet();
  };
  const off = engine.state.subscribe(follow);
  return {
    take: () => others().forEach(bring),
    takeLeft: (history) => {
      const given: Given = { version: () => "", history: () => history };
      left.push(given);
      bring(given);
    },
    setPause: async (pause) => {
      keepPause(channel, pause);
      await Promise.all(others().map((kept) => kept.setPause(pause)));
      // A pause ends the sessions of the one that records.
      meet();
    },
    purge: async (at) => void (await Promise.all(others().map((kept) => kept.purge(at)))),
    leave: () => {
      off();
      stop();
      const at = record.indexOf(own);
      if (at >= 0) record.splice(at, 1);
    },
  };
}
