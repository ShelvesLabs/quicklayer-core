// One capture per client and account: when two editions are loaded side by side, only the one
// holding the lease records play. The one that leads takes it as soon as no game is open, and
// another follows it and takes over when it leaves.
import type { CaptureHandle, CaptureSink, CaptureSource, Scheduler } from "../engine/engine";
import { systemScheduler } from "../platform";
import type { Store } from "../shared/store";
import { MINUTE } from "../shared/time";

/** Who holds the capture now, as this edition sees it. */
export type LeaseState = (
  | { readonly held: true }
  /** `holder`: the other edition's id, or null while nobody holds it. */
  | { readonly held: false; readonly holder: string | null }
) & {
  /** Whether this edition is the one in use, when that is not the same as holding the capture: an
   *  edition that leads is in use from the start, and the one it takes over from is not.
   *  @since 0.3.0 */
  readonly inUse?: boolean;
};

/**
 * Whether an edition is the one in use among those in the client: it gives the notices, reads the
 * saves and offers its history to others.
 * @since 0.3.0
 */
export const isInUse = (state: LeaseState | null): boolean =>
  state !== null && (state.inUse ?? state.held);

/**
 * Keeps something going while no other edition is the one in use: from the start, stopped when
 * another turns out to be, and started again when it leaves.
 *
 * @returns The stop.
 * @since 0.3.0
 */
export function whileInUse(
  lease: Pick<Store<{ readonly state: LeaseState | null }>, "get" | "subscribe">,
  start: () => () => void,
): () => void {
  let stop: (() => void) | null = null;
  const end = () => {
    stop?.();
    stop = null;
  };
  const follow = () => {
    const { state } = lease.get();
    if (state !== null && !isInUse(state)) end();
    else stop ??= start();
  };
  follow();
  const off = lease.subscribe(follow);
  return () => {
    off();
    end();
  };
}

/** What `acquire` gives back to let the capture go. */
export interface LeaseHandle {
  /** Gives the capture up (unload, update). Safe to call twice. */
  release(): void;
  /** Says this edition is no longer busy: one that leads may take the capture now.
   *  @since 0.3.0 */
  settled(): void;
}

/**
 * An edition's part in the line.
 * @since 0.3.0
 */
export interface LeasePart {
  /** It comes before the others, also when one of them holds the capture already. */
  readonly leads?: boolean;
  /** Whether it cannot let the capture go now, as with a game open; never, when left out. */
  readonly isBusy?: () => boolean;
}

/** The coordination an edition binds; it is the only thing two editions share. */
export interface CaptureLease {
  /** Asks for the capture: the listener gets the first answer and every change after it. */
  acquire(owner: string, listener: (state: LeaseState) => void, part?: LeasePart): LeaseHandle;
}

// Every edition that shares a channel finds the same record under this key, whatever copy of the
// package it bundles. A change to the record's shape takes a new key.
const RECORD = Symbol.for("quicklayer.capture-lease.v1");

interface Asker {
  readonly owner: string;
  readonly listener: (state: LeaseState) => void;
  readonly leads?: boolean;
  /** Missing from an edition older than the ones that lead, which keeps what it holds. */
  readonly isBusy?: () => boolean;
}

interface LeaseRecord {
  /** The holder first, then the others in the order they asked. */
  readonly line: Asker[];
}

function recordOn(channel: object): LeaseRecord {
  const found = Reflect.get(channel, RECORD) as LeaseRecord | undefined;
  if (found) return found;
  const made: LeaseRecord = { line: [] };
  Object.defineProperty(channel, RECORD, { value: made, configurable: true });
  return made;
}

// An older holder knows of no edition that leads, and goes on as the one in use.
function inUseOf({ line }: LeaseRecord): Asker | undefined {
  const [holder] = line;
  return holder?.isBusy ? (line.find((asker) => asker.leads) ?? holder) : holder;
}

function stateOf(record: LeaseRecord, asker: Asker): LeaseState {
  const [holder] = record.line;
  const held = asker === holder;
  const inUse = asker === inUseOf(record);
  return {
    ...(held ? { held } : { held, holder: holder?.owner ?? null }),
    ...(inUse !== held && { inUse }),
  };
}

function tell(record: LeaseRecord, asker: Asker): void {
  try {
    asker.listener(stateOf(record, asker));
  } catch {
    // One edition's listener failing keeps no other from hearing.
  }
}

// Hearing may make one leave.
const tellAll = (record: LeaseRecord) => {
  for (const asker of [...record.line]) if (record.line.includes(asker)) tell(record, asker);
};

const leadFirst = ({ line }: LeaseRecord) => {
  const at = line.findIndex((asker) => asker.leads);
  if (at > 0) line.unshift(...line.splice(at, 1));
};

// The one that held it stops before the next starts, and hears again once that one has started.
function passOn(record: LeaseRecord): void {
  const [holder] = record.line;
  if (!holder?.isBusy || holder.isBusy()) return;
  leadFirst(record);
  if (record.line[0] === holder) return;
  tell(record, holder);
  tellAll(record);
}

// A copy asking again under its own id is the same edition loaded again: it takes the earlier
// copy's place in the line, which a copy that went away without releasing would otherwise keep.
function join(record: LeaseRecord, asker: Asker): void {
  const { line } = record;
  const earlier = line.findIndex((other) => other.owner === asker.owner);
  if (earlier < 0) line.push(asker);
  else line[earlier] = asker;
  if (earlier === 0 || asker.leads) tellAll(record);
  else tell(record, asker);
  passOn(record);
}

function leave(record: LeaseRecord, asker: Asker): void {
  const at = record.line.indexOf(asker);
  if (at < 0) return;
  record.line.splice(at, 1);
  if (at === 0) leadFirst(record);
  if (at === 0 || asker.leads) tellAll(record);
}

const never = () => false;

/**
 * The lease over a channel every edition in the client can reach, such as the client's global
 * object. The first to ask holds the capture until one that leads comes; when it leaves, the next
 * in line takes it.
 *
 * @example
 * const lease = sharedLease(globalThis);
 * const handle = lease.acquire("my-edition", (state) => console.log(state.held));
 * // on unload
 * handle.release();
 */
export function sharedLease(channel: object): CaptureLease {
  return {
    acquire(owner, listener, { leads = false, isBusy = never } = {}) {
      const record = recordOn(channel);
      const asker: Asker = { owner, listener, leads, isBusy };
      join(record, asker);
      return {
        release: () => leave(record, asker),
        settled: () => {
          if (record.line[0] === asker) passOn(record);
        },
      };
    },
  };
}

// Opened again within this time, the longest the user may set, a game is still in its session.
const REST_MS = 10 * MINUTE;

/** The sink, hearing which games are open: `settled` is called once the last one's session is
 *  over. */
function followPlay(sink: CaptureSink, scheduler: Scheduler, settled: () => void) {
  const open = new Set<number>();
  let rest: unknown = null;
  const clear = () => {
    scheduler.clearTimeout(rest);
    rest = null;
  };
  const closed = (appId: number) => {
    if (!open.delete(appId) || open.size > 0) return;
    rest = scheduler.setTimeout(() => {
      rest = null;
      settled();
    }, REST_MS);
  };
  const hear: CaptureSink = (signal, at) => {
    if (signal.kind === "app.start") {
      clear();
      open.add(signal.appId);
    }
    if (signal.kind === "app.stop") closed(signal.appId);
    sink(signal, at);
  };
  return {
    hear,
    isBusy: () => open.size > 0 || rest !== null,
    stop() {
      clear();
      open.clear();
    },
  };
}

/** The source, on while the lease is held; `hold` answers false when it cannot be. */
function heldSource(source: CaptureSource, play: ReturnType<typeof followPlay>) {
  let inner: CaptureHandle | null = null;
  const drop = () => {
    play.stop();
    inner?.stop();
    inner = null;
    return true;
  };
  const take = () => {
    inner ??= source.start(play.hear);
    return inner !== null;
  };
  return { drop, hold: (held: boolean) => (held ? take() : drop()) };
}

/**
 * How a leased source joins the line.
 * @since 0.3.0
 */
export interface LeasedSourceOptions extends Pick<LeasePart, "leads"> {
  /** The timer of the time a closed game may still open again in its session. */
  readonly scheduler?: Scheduler;
}

/**
 * The source, started only while this edition holds the lease and stopped when it loses it, which
 * is never with a game open unless the edition leaves; `told` hears each answer. A source the
 * platform cannot feed gives the lease up, so the next edition in line can try its own, and one
 * that cannot from the start answers unavailable.
 *
 * @example
 * const source = leasedSource(mySource, sharedLease(globalThis), "my-edition");
 * const engine = createEngine({ kv, storage: "persistent", source, clock, scheduler });
 */
export function leasedSource(
  source: CaptureSource,
  lease: CaptureLease,
  owner: string,
  told: (state: LeaseState) => void = () => {},
  { leads, scheduler = systemScheduler }: LeasedSourceOptions = {},
): CaptureSource {
  const start = (sink: CaptureSink): CaptureHandle | null => {
    let handle: LeaseHandle | null = null;
    let unavailable = false;
    const play = followPlay(sink, scheduler, () => handle?.settled());
    const { hold, drop } = heldSource(source, play);
    const leave = () => {
      drop();
      handle?.release();
    };
    const follow = (state: LeaseState) => {
      unavailable = !hold(state.held);
      if (!unavailable || !handle) return told(state);
      leave();
      told({ held: false, holder: null });
    };
    handle = lease.acquire(owner, follow, { leads, isBusy: play.isBusy });
    if (unavailable) leave();
    return unavailable ? null : { stop: leave };
  };
  return { id: source.id, start };
}
