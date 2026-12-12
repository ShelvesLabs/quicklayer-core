// The Deck Shelves binding: each game's habits as fields Deck Shelves filters and sorts by, and
// play over a period as a history provider, offered through the API's own client, so it works
// whichever of the two loads first.
import { type DeckShelvesClientOptions, register, type Unsubscribe } from "@deck-shelves/api";
import type { LeaseState } from "../capture/lease";
import type { Store } from "../shared/store";
import { habitsIntegration, type ProviderEngine } from "./provider";

export { HISTORY_METRICS, historyProvider, type ProviderView } from "./history";
export {
  API_RANGE,
  HABIT_FIELDS,
  habitsIntegration,
  habitsProvider,
  type ProviderEngine,
} from "./provider";

/**
 * Offers the habits and the history to Deck Shelves now, or once it loads, and again after each of
 * its restarts and updates.
 *
 * @returns The cancel, which takes the fields and the history off Deck Shelves wherever the offer
 *   stands.
 * @throws What the Deck Shelves client throws on its direct path, when Deck Shelves is already
 *   loaded; once it loads later, those errors go to `options.onError` instead. A refused
 *   integration throws nothing: Deck Shelves lists it as refused.
 * @example
 * const cancel = registerHabits(engine, { onError: (e) => console.warn(e.code, e.message) });
 * // on unload
 * cancel();
 */
export function registerHabits(
  engine: ProviderEngine,
  options?: DeckShelvesClientOptions,
): Unsubscribe {
  return register(habitsIntegration(engine), options);
}

/**
 * Offers the habits and the history only while this edition holds the capture, and takes them
 * back when it loses it: the edition that records is the one whose history they read, and Deck
 * Shelves takes one integration per name.
 *
 * @param lease Who holds the capture, as the edition keeps what `leasedSource` tells it.
 * @param onError Hears what the Deck Shelves client throws or reports; the offer then stays off
 *   until the lease changes.
 * @returns The stop, which also takes the offer back.
 */
export function registerWhileHeld(
  engine: ProviderEngine,
  lease: Store<{ readonly state: LeaseState | null }>,
  onError: (error: unknown) => void,
): Unsubscribe {
  let cancel: Unsubscribe | null = null;
  const withdraw = () => {
    cancel?.();
    cancel = null;
  };
  const offer = () => {
    try {
      cancel = registerHabits(engine, { onError });
    } catch (error) {
      onError(error);
    }
  };
  const follow = () => {
    if (lease.get().state?.held !== true) withdraw();
    else if (!cancel) offer();
  };
  follow();
  const stop = lease.subscribe(follow);
  return () => {
    stop();
    withdraw();
  };
}
