/** The settings that drive the engine, and their defensive mapping from the declared values. */

export interface EngineSettings {
  /** Days finished sessions are kept in full. */
  readonly retentionDays: number;
  /** Sessions shorter than this are dropped, in minutes. */
  readonly minSessionMinutes: number;
  /** Whether the running game's session can appear among the cards. */
  readonly showCurrentSession: boolean;
  /** The games left out of the cards, by app id. */
  readonly hiddenGames: readonly number[];
}

/** The retention that keeps every session: a century, longer than any device keeps a history. */
export const KEEP_ALL_DAYS = 36_500;

/** The settings used until the edition gives others: 30 days, 5 minutes, current session shown. */
export const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  retentionDays: 30,
  minSessionMinutes: 5,
  showCurrentSession: true,
  hiddenGames: [],
};

/** The id of the setting that keeps the games left out of the cards, as app ids with commas. */
export const HIDDEN_GAMES = "hiddenGames";

/** The app ids in the stored text; anything else in it is skipped. */
export function hiddenGames(values: Readonly<Record<string, unknown>>): number[] {
  const text = values[HIDDEN_GAMES];
  if (typeof text !== "string") return [];
  const ids = text.split(",").map((id) => Number(id.trim()));
  return [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
}

/** The stored text with this game left out of the cards, or brought back. */
export function withHidden(
  values: Readonly<Record<string, unknown>>,
  appId: number,
  hidden: boolean,
): string {
  const others = hiddenGames(values).filter((id) => id !== appId);
  return (hidden ? [...others, appId] : others).join(",");
}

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
    hiddenGames: hiddenGames(values),
  };
}
