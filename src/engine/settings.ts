/** The settings that drive the engine, and their defensive mapping from the declared values. */

export interface EngineSettings {
  readonly retentionDays: number;
  readonly minSessionMinutes: number;
  readonly showCurrentSession: boolean;
}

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
