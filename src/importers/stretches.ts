// Stretches of time in order, asked which of them one crosses.

/** A session's time, or a folded day's from its first start to its last end. */
export interface Stretch {
  readonly start: number;
  readonly end: number;
}

export const inOrder = <T extends Stretch>(stretches: readonly T[]): T[] =>
  [...stretches].sort((a, b) => a.start - b.start);

/** How many of the stretches, in order of start, begin before `at`. */
export function startedBy(sorted: readonly Stretch[], at: number): number {
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle].start < at) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Tells whether a stretch crosses any of the ones given. */
export function crosser(held: readonly Stretch[]): (s: Stretch) => boolean {
  const sorted = inOrder(held);
  // The latest end among each stretch and the ones before it.
  const ends: number[] = [];
  for (const [i, h] of sorted.entries()) ends.push(Math.max(h.end, ends[i - 1] ?? 0));
  return (s) => {
    const before = startedBy(sorted, s.end);
    return before > 0 && ends[before - 1] > s.start;
  };
}

/** The time between two stretches, in ms; zero for two that cross or touch. */
export const apartBy = (a: Stretch, b: Stretch) => Math.max(0, a.start - b.end, b.start - a.end);
