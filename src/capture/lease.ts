// One capture per client and account: when two editions run side by side, only the one holding
// the lease records play; the other follows it and takes over when it leaves.

/** Who holds the capture now, as this edition sees it. */
export type LeaseState =
  | { readonly held: true }
  /** `holder`: the other edition's id, or null while nobody holds it. */
  | { readonly held: false; readonly holder: string | null };

export interface LeaseHandle {
  /** Gives the capture up (unload, update, pause). Safe to call twice. */
  release(): void;
}

/** The coordination an edition binds; it is the only thing two editions share. */
export interface CaptureLease {
  /** Asks for the capture: the listener gets the first answer and every change after it. */
  acquire(owner: string, listener: (state: LeaseState) => void): LeaseHandle;
}
