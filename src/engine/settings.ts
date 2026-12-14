/** The settings that drive the engine, and their defensive mapping from the declared values. */

export interface EngineSettings {
  /** Days finished sessions are kept in full. */
  readonly retentionDays: number;
  /** Sessions shorter than this are dropped, in minutes. */
  readonly minSessionMinutes: number;
  /** Whether the running game's session can appear among the cards. */
  readonly showCurrentSession: boolean;
}

/** The retention that keeps every session: a century, longer than any device keeps a history. */
export const KEEP_ALL_DAYS = 36_500;

/** The settings used until the edition gives others: 30 days, 5 minutes, current session shown. */
export const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  retentionDays: 30,
  minSessionMinutes: 5,
  showCurrentSession: true,
};

function num(v: unknown, fallback: number): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return fallback;
}

/** Declared settings → engine settings, ignoring values of the wrong type. */
export function engineSettings(values: Readonly<Record<string, unknown>>): EngineSettings {
  return {
    retentionDays: num(values.retentionDays, DEFAULT_ENGINE_SETTINGS.retentionDays),
    minSessionMinutes: num(values.minSessionMinutes, DEFAULT_ENGINE_SETTINGS.minSessionMinutes),
    showCurrentSession: values.showCurrentSession !== false,
  };
}
