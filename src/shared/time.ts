/** Time units and calendar helpers. Every function takes `now`/offsets explicitly (deterministic). */
export const SECOND = 1000;
/** A minute, in ms. */
export const MINUTE = 60 * SECOND;
/** An hour, in ms. */
export const HOUR = 60 * MINUTE;
/** A day, in ms. */
export const DAY = 24 * HOUR;

/**
 * Local calendar day number of a timestamp. `tzOffsetMin` uses the meaning of
 * `Date#getTimezoneOffset()` (minutes to add to local time to get UTC).
 */
export function dayIndex(ms: number, tzOffsetMin = 0): number {
  return Math.floor((ms - tzOffsetMin * MINUTE) / DAY);
}

/** `value` held between `min` and `max`. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
