// The export's units, shared by the writer and the reader.
import { SECOND } from "../shared/time";

export const seconds = (ms: number) => Math.round(ms / SECOND);

/** Whole seconds in ms; NaN for anything else. */
export const wholeMs = (v: unknown) =>
  Number.isSafeInteger(v) ? (v as number) * SECOND : Number.NaN;

/** The most a day's total says about its longest session, in ms. */
export const meanMs = (activeSeconds: number, sessions: number) =>
  Math.round((activeSeconds * SECOND) / sessions);
