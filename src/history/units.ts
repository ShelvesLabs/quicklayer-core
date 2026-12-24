// The export's units, shared by the writer and the reader.
import { SECOND } from "../shared/time";

export const seconds = (ms: number) => Math.round(ms / SECOND);

/** The most a day's total says about its longest session, in ms. */
export const meanMs = (activeSeconds: number, sessions: number) =>
  Math.round((activeSeconds * SECOND) / sessions);
