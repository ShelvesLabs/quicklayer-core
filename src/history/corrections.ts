// A closed session's time as the user set it, with what was observed beside it.
import type { Session } from "../sessions/sessions";
import type { Correction } from "./records";

export const correctedIds = (sessions: readonly Session[]) =>
  new Set(sessions.filter((s) => s.corrected).map((s) => s.id));

/** What was observed of a session's time, whatever was set over it since. */
function observedOf({ activeMs, uncertainMs, corrected }: Session) {
  return corrected ?? { observedMs: activeMs, uncertainMs };
}

export function applyCorrection(s: Session, c: Correction | undefined): Session {
  if (!c) return s;
  const { observedMs, uncertainMs = 0 } = observedOf(s);
  // A time the user set says nothing of when the player touched the controls.
  const { noInputMs: _observed, ...rest } = s;
  return {
    ...rest,
    activeMs: c.activeMs,
    uncertainMs: 0,
    corrected: { observedMs, at: c.at, ...(uncertainMs > 0 && { uncertainMs }) },
  };
}
