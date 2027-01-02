/** The settings that drive the engine, and their defensive mapping from the declared values. */

export interface EngineSettings {
  /** Days finished sessions are kept in full. */
  readonly retentionDays: number;
  /** Sessions shorter than this are dropped, in minutes. */
  readonly minSessionMinutes: number;
  /** A game opened again within this many minutes of closing goes on in the same session. */
  readonly mergeGapMinutes: number;
  /** Whether the running game's session can appear among the cards. */
  readonly showCurrentSession: boolean;
  /** The games left out of the cards, by app id. */
  readonly hiddenGames: readonly number[];
  /**
   * The games whose time without input is left out of their play, by app id.
   * @since 0.3.0
   */
  readonly idleLeftOut: readonly number[];
  /** Whether nothing is made final or folded yet, as the other settings may not be the user's. */
  readonly keepEvents?: boolean;
}

/** The retention that keeps every session: a century, longer than any device keeps a history. */
export const KEEP_ALL_DAYS = 36_500;

/** The settings used until the edition gives others: 30 days, 5 minutes, sessions joined within
 *  2 minutes, current session shown. */
export const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  retentionDays: 30,
  minSessionMinutes: 5,
  mergeGapMinutes: 2,
  showCurrentSession: true,
  hiddenGames: [],
  idleLeftOut: [],
};

/** The id of the setting that keeps the games left out of the cards, as app ids with commas. */
export const HIDDEN_GAMES = "hiddenGames";

/**
 * The id of the setting that keeps the games whose time without input is left out, as app ids with
 * commas.
 * @since 0.3.0
 */
export const IDLE_LEFT_OUT = "idleLeftOut";

function gamesIn(values: Readonly<Record<string, unknown>>, key: string): number[] {
  const text = values[key];
  if (typeof text !== "string") return [];
  const ids = text.split(",").map((id) => Number(id.trim()));
  return [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
}

function withGame(
  values: Readonly<Record<string, unknown>>,
  key: string,
  appId: number,
  on: boolean,
) {
  const others = gamesIn(values, key).filter((id) => id !== appId);
  return (on ? [...others, appId] : others).join(",");
}

/** The app ids in the stored text; anything else in it is skipped. */
export const hiddenGames = (values: Readonly<Record<string, unknown>>): number[] =>
  gamesIn(values, HIDDEN_GAMES);

/** The stored text with this game left out of the cards, or brought back. */
export const withHidden = (
  values: Readonly<Record<string, unknown>>,
  appId: number,
  hidden: boolean,
): string => withGame(values, HIDDEN_GAMES, appId, hidden);

/**
 * The games whose time without input is left out, from the stored text.
 * @since 0.3.0
 */
export const idleLeftOut = (values: Readonly<Record<string, unknown>>): number[] =>
  gamesIn(values, IDLE_LEFT_OUT);

/**
 * The stored text with this game's time without input left out of its play, or counted again.
 * @since 0.3.0
 */
export const withIdleLeftOut = (
  values: Readonly<Record<string, unknown>>,
  appId: number,
  leftOut: boolean,
): string => withGame(values, IDLE_LEFT_OUT, appId, leftOut);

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
    mergeGapMinutes: num(values.mergeGapMinutes, DEFAULT_ENGINE_SETTINGS.mergeGapMinutes),
    showCurrentSession: values.showCurrentSession !== false,
    hiddenGames: hiddenGames(values),
    idleLeftOut: idleLeftOut(values),
  };
}
