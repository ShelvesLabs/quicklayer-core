// The Deck Shelves binding: each game's habits as fields Deck Shelves filters and sorts by, offered
// through the API's own client, so it works whichever of the two loads first.
import { type DeckShelvesClientOptions, register, type Unsubscribe } from "@deck-shelves/api";
import { habitsIntegration, type ProviderEngine } from "./provider";

export {
  API_RANGE,
  HABIT_FIELDS,
  habitsIntegration,
  habitsProvider,
  type ProviderEngine,
} from "./provider";

/**
 * Offers the habits to Deck Shelves now, or once it loads, and again after each of its restarts and
 * updates.
 *
 * @returns The cancel, which takes the fields off Deck Shelves wherever the offer stands.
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
