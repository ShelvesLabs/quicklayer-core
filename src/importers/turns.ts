// A long file is worked through in turns, so a page that shows it goes on answering.
import { systemClock, systemScheduler } from "../platform";

/** The longest the work goes on before it lets the page draw, in ms: half of a frame. */
const TURN_MS = 8;

const nextTurn = () =>
  new Promise<void>((resolve) => {
    systemScheduler.setTimeout(resolve, 0);
  });

/** Awaited between two pieces of work: it lets others run once the turn is over. */
export type Turn = () => Promise<void>;

/** The turns of one piece of work, the first from now on. */
export function turns(): Turn {
  let began = systemClock.mono();
  return async () => {
    if (systemClock.mono() - began < TURN_MS) return;
    await nextTurn();
    began = systemClock.mono();
  };
}
