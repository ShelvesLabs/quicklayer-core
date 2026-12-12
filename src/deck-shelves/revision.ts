import type { Engine } from "../engine/engine";

/** Calls `onChange` each time the engine's revision moves; gives the call that stops it. */
export function revisionChanges(engine: Pick<Engine, "state">, onChange: () => void): () => void {
  let revision = engine.state.get().revision;
  return engine.state.subscribe(() => {
    const next = engine.state.get().revision;
    if (next !== revision) onChange();
    revision = next;
  });
}
