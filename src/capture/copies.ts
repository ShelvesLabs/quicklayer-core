import { createStore, type Store } from "../shared/store";

const RECORD = Symbol.for("quicklayer.copies.v1");

export interface CopyState {
  /** The loader's: asked for by the user. The hub's: in the strip. */
  readonly ownTab?: boolean;
}

export interface Copies {
  readonly loader?: CopyState;
  readonly hub?: CopyState;
}

export function copiesOn(channel: object): Store<Copies> {
  const found = Reflect.get(channel, RECORD) as Store<Copies> | undefined;
  if (found) return found;
  const made = createStore<Copies>({});
  Object.defineProperty(channel, RECORD, { value: made, configurable: true });
  return made;
}
