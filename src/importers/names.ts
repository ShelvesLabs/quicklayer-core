// Names of games as a file writes them, made safe to show: a file may hold characters that break
// a line or turn the text around them.

const MAX_NAME = 500;

const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;
const DIRECTIONS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/** A name on one line, with no mark of direction, trimmed and cut; empty when nothing is left. */
export const plainName = (name: string): string =>
  name.replace(DIRECTIONS, "").replace(BREAKS, " ").trim().slice(0, MAX_NAME);
