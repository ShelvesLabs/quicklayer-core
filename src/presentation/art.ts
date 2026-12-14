import { createStore, type Store } from "../index";

// The games' art as an observable, read once per game and per drawing: the next showing reads
// again, since a local address changes when its image may have changed.

/** The art read so far. */
export interface ArtState {
  /** App id → its candidates; games not read yet, or whose read failed, are absent. */
  readonly art: Readonly<Record<number, GameArt>>;
}

/** The games' art as an observable. Reads each game once per drawing. */
export interface Art {
  /** The art known so far; changes as answers come. */
  readonly state: Store<ArtState>;
  /** Reads the art of games not asked for in this drawing; ignored without a source. */
  request(appIds: readonly number[]): void;
  /** The arrangement is no longer drawn: the next drawing reads its games again. */
  drawingEnded(): void;
  /** Drops the listeners and ignores answers still on their way. Safe to call twice. */
  dispose(): void;
}

/** What `createArt` needs. */
export interface ArtConfig {
  /** Where art is read from, or null for none. */
  readonly source: ArtSource | null;
  /** Called with `art` and what a failed read threw; the others go on. */
  readonly onError?: (where: string, error: unknown) => void;
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * The address when it is an image address the cards may load, null otherwise: relative to the
 * document, http or https, an inline image or a blob. The candidates come from the platform's
 * library only; this drops anything else a source might hand over (a script address, inline text).
 */
export function artAddress(url: unknown): string | null {
  if (typeof url !== "string" || url.trim() === "") return null;
  const address = url.trim();
  if (address.startsWith("//")) return null;
  if (!SCHEME.test(address)) return address;
  return /^(https?:|blob:|data:image\/)/i.test(address) ? address : null;
}

const images = (list: unknown): readonly string[] =>
  Array.isArray(list) ? list.flatMap((url) => artAddress(url) ?? []) : [];

/**
 * Builds the art reader over a source. Only addresses the cards may load are kept.
 * @example
 * const art = createArt({ source: null });
 * art.request([910001]);
 * art.dispose();
 */
export function createArt(config: ArtConfig): Art {
  const report = config.onError ?? (() => undefined);
  const asked = new Set<number>();
  // The newest read of each game: an older answer that arrives later is ignored.
  const latest = new Map<number, number>();
  let reads = 0;
  let disposed = false;
  const state = createStore<ArtState>({ art: {} });

  function keep(appId: number, read: number, found: GameArt): void {
    if (disposed || latest.get(appId) !== read) return;
    const art = {
      capsule: images(found?.capsule),
      icon: images(found?.icon),
      header: images(found?.header),
    };
    state.set({ art: { ...state.get().art, [appId]: art } });
  }

  function ask(source: ArtSource, appId: number): void {
    if (asked.has(appId)) return;
    asked.add(appId);
    const read = ++reads;
    latest.set(appId, read);
    source.read(appId).then(
      (found) => keep(appId, read, found),
      (error) => report("art", error),
    );
  }

  return {
    state,
    request(appIds) {
      const source = config.source;
      if (!source || disposed) return;
      for (const appId of new Set(appIds)) ask(source, appId);
    },
    drawingEnded() {
      asked.clear();
    },
    dispose() {
      disposed = true;
      state.clear();
    },
  };
}

/** The candidates of the art kinds the cards use, in the order to try them. */
export interface GameArt {
  /** The cover, upright. */
  readonly capsule: readonly string[];
  /** The small square picture. */
  readonly icon: readonly string[];
  /** The wide banner; a source without one leaves it out. */
  readonly header?: readonly string[];
}

/** Where an edition reads games' art from. */
export interface ArtSource {
  /** The art of one game; a list may be empty. Rejects when the read failed. */
  read(appId: number): Promise<GameArt>;
}
