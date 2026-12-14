// One capture per client and account: when two editions run side by side, only the one holding
// the lease records play; the other follows it and takes over when it leaves.
import type { CaptureHandle, CaptureSource } from "../engine/engine";

/** Who holds the capture now, as this edition sees it. */
export type LeaseState =
  | { readonly held: true }
  /** `holder`: the other edition's id, or null while nobody holds it. */
  | { readonly held: false; readonly holder: string | null };

/** What `acquire` gives back to let the capture go. */
export interface LeaseHandle {
  /** Gives the capture up (unload, update, pause). Safe to call twice. */
  release(): void;
}

/** The coordination an edition binds; it is the only thing two editions share. */
export interface CaptureLease {
  /** Asks for the capture: the listener gets the first answer and every change after it. */
  acquire(owner: string, listener: (state: LeaseState) => void): LeaseHandle;
}

// Every edition that shares a channel finds the same record under this key, whatever copy of the
// package it bundles. A change to the record's shape takes a new key.
const RECORD = Symbol.for("quicklayer.capture-lease.v1");

interface Asker {
  readonly owner: string;
  readonly listener: (state: LeaseState) => void;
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

function tell(asker: Asker, holder: Asker | undefined): void {
  try {
    asker.listener(
      asker === holder ? { held: true } : { held: false, holder: holder?.owner ?? null },
    );
  } catch {
    // One edition's listener failing keeps no other from hearing.
  }
}

const tellAll = (record: LeaseRecord) => {
  for (const asker of record.line) tell(asker, record.line[0]);
};

// A copy asking again under its own id is the same edition loaded again: it takes the earlier
// copy's place in the line, which a copy that went away without releasing would otherwise keep.
function join(record: LeaseRecord, asker: Asker): void {
  const earlier = record.line.findIndex((other) => other.owner === asker.owner);
  if (earlier < 0) {
    record.line.push(asker);
    tell(asker, record.line[0]);
    return;
  }
  record.line[earlier] = asker;
  if (earlier === 0) tellAll(record);
  else tell(asker, record.line[0]);
}

function leave(record: LeaseRecord, asker: Asker): void {
  const at = record.line.indexOf(asker);
  if (at < 0) return;
  record.line.splice(at, 1);
  if (at === 0) tellAll(record);
}

/**
 * The lease over a channel every edition in the client can reach, such as the client's global
 * object. The first to ask holds the capture; when it leaves, the next in line takes it.
 *
 * @example
 * const lease = sharedLease(globalThis);
 * const handle = lease.acquire("my-edition", (state) => console.log(state.held));
 * // on unload
 * handle.release();
 */
export function sharedLease(channel: object): CaptureLease {
  return {
    acquire(owner, listener) {
      const record = recordOn(channel);
      const asker: Asker = { owner, listener };
      join(record, asker);
      return { release: () => leave(record, asker) };
    },
  };
}

/**
 * The source, started only while this edition holds the lease and stopped when it loses it;
 * `told` hears each answer. A source the platform cannot feed answers unavailable and gives the
 * lease up, so the next edition in line can try its own.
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
): CaptureSource {
  return {
    id: source.id,
    start(sink) {
      let inner: CaptureHandle | null = null;
      let unavailable = false;
      const take = () => {
        if (inner) return;
        inner = source.start(sink);
        unavailable = inner === null;
      };
      const drop = () => {
        inner?.stop();
        inner = null;
      };
      const handle = lease.acquire(owner, (state) => {
        if (state.held) take();
        else drop();
        told(state);
      });
      if (unavailable) {
        handle.release();
        return null;
      }
      return {
        stop() {
          drop();
          handle.release();
        },
      };
    },
  };
}
