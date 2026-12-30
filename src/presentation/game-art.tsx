// A game's picture beside its name in the statistics: its icon, else its cover, read once per
// showing of the page through the same reader the cards use.
import { useEffect } from "react";
import { createStore } from "../index";
import type { Art, ArtMemory, ArtState, GameArt } from "./art";
import { chainKey, useArtChain } from "./art-chain";
import { useStore } from "./hooks";

/** What the pictures need from the art reader. */
export type PageArt = Pick<Art, "state" | "request" | "drawingEnded" | keyof ArtMemory>;

type Kind = "icon" | "capsule";

interface PictureProps {
  readonly appId: number;
  readonly art?: GameArt;
  readonly memory?: ArtMemory;
}

const addresses = (art: GameArt | undefined) => [...(art?.icon ?? []), ...(art?.capsule ?? [])];

function Picture(props: PictureProps & { readonly candidates: readonly string[] }) {
  const chain = useArtChain(props.memory, props.appId, "picture", props.candidates);
  // An empty box keeps the names in line while the art is unknown or none loads.
  if (chain.address === undefined) return <span className="ql-game-art" aria-hidden="true" />;
  const kind: Kind = props.art?.icon.includes(chain.address) ? "icon" : "capsule";
  return (
    <img
      className={`ql-game-art ql-game-art--${kind}`}
      src={chain.src}
      alt=""
      draggable={false}
      onLoad={chain.onLoad}
      onError={chain.onError}
    />
  );
}

/** The picture of one game, from the art known so far: its icon, else its cover. */
export function GamePicture(props: PictureProps) {
  const candidates = addresses(props.art);
  // A new list starts its chain again; one whose revisions alone changed keeps its picture.
  return <Picture key={chainKey(candidates)} {...props} candidates={candidates} />;
}

/** The art known for the games listed, asked for once per showing of the page. */
export function useGamesArt(art: PageArt | undefined, appIds: readonly number[]) {
  const key = JSON.stringify(appIds);
  useEffect(() => {
    const ids = JSON.parse(key) as number[];
    if (art && ids.length > 0) art.request(ids);
  }, [art, key]);
  useEffect(() => () => art?.drawingEnded(), [art]);
  return useKnownArt(art);
}

/** Draws the picture of each game listed. */
export function useGamePictures(art: PageArt | undefined, appIds: readonly number[]) {
  const known = useGamesArt(art, [...new Set(appIds)]);
  return (appId: number) => <GamePicture appId={appId} art={known[appId]} memory={art} />;
}

// Without a reader the page draws empty boxes.
const NO_ART = /* @__PURE__ */ createStore<ArtState>({ art: {} });

function useKnownArt(art: PageArt | undefined) {
  return useStore(art?.state ?? NO_ART).art;
}
