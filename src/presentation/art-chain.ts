// Which of a picture's addresses to show: the one that last loaded for it when it is still a
// candidate, else the first not known to fail, and the next one when it fails too. A store image
// held in memory shows in the same frame; one that loads from the network is kept.
import { type SyntheticEvent, useState } from "react";
import type { ArtMemory } from "./art";

const NOTHING_FAILED: ReadonlySet<string> = new Set();

/** The address to show and the image's load and error handlers. */
export interface ArtChain {
  /** The chain's address, none when every candidate failed. */
  readonly address: string | undefined;
  /** What to draw for it: the image in memory when the store holds it. */
  readonly src: string | undefined;
  readonly onLoad: (event: SyntheticEvent<HTMLImageElement>) => void;
  readonly onError: () => void;
}

const preferred = (chain: readonly string[], last: string | undefined) =>
  last !== undefined && chain.includes(last) ? last : chain[0];

/** The candidates' chain for one picture of an app; without a memory, only this picture's own
 *  failures are skipped. */
export function useArtChain(
  memory: ArtMemory | undefined,
  appId: number,
  kind: string,
  candidates: readonly string[],
): ArtChain {
  const [failed, setFailed] = useState(NOTHING_FAILED);
  const chain = (memory?.untried(candidates) ?? candidates).filter((src) => !failed.has(src));
  const src = preferred(chain, memory?.lastLoaded(appId, kind));
  const shown = src !== undefined && memory ? memory.held(src) : src;
  const onError = () => {
    if (src === undefined) return;
    memory?.missed(appId, src);
    setFailed(new Set(failed).add(src));
  };
  // An image that answers with nothing to draw counts as failed.
  const onLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    if (event.currentTarget.naturalWidth === 0) onError();
    else if (src !== undefined) memory?.loaded(appId, kind, src);
  };
  return { address: src, src: shown, onLoad, onError };
}

/** A list's identity apart from its revisions: the picture on screen stays while only those
 *  change, until the new address loads. */
export function chainKey(candidates: readonly string[]): string {
  return candidates.map((src) => src.replace(/[?#].*$/, "")).join("\n");
}
