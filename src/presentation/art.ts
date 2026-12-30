import { type Clock, createStore, type Store, systemClock } from "../index";
import { type ArtCache, type ArtCachePort, cacheInUse } from "./art-cache";

// The games' art as an observable, read once per game and per drawing: the next showing reads
// again, since a local address changes when its image may have changed. What loaded and what did
// not is remembered until the plugin stops, so a picture starts from the address that worked while
// the game's art reads the same.

/** The art read so far. */
export interface ArtState {
  /** App id → its candidates; games not read yet, or whose read failed, are absent. */
  readonly art: Readonly<Record<number, GameArt>>;
}

/** What the pictures remember of the art while the plugin runs. */
export interface ArtMemory {
  /** Notes the address that loaded for the app's picture of that kind. */
  loaded(appId: number, kind: string, address: string): void;
  /** The address that last loaded for the app's picture of that kind. */
  lastLoaded(appId: number, kind: string): string | undefined;
  /** Notes an address of the app that did not load; no picture tries it again until it is
   *  forgotten. */
  missed(appId: number, address: string): void;
  /** The addresses still worth trying, in their order. */
  untried(addresses: readonly string[]): readonly string[];
  /** What to draw for an address: the image in memory when the store's images hold it. */
  held(address: string): string;
}

/** The games' art as an observable. Reads each game once per drawing. */
export interface Art extends ArtMemory {
  /** The art known so far; changes as answers come. */
  readonly state: Store<ArtState>;
  /** Reads the art of games not asked for in this drawing; ignored without a source. */
  request(appIds: readonly number[]): void;
  /** The arrangement is no longer drawn: the next drawing reads its games again. */
  drawingEnded(): void;
  /** The client may have changed these apps' art, or any app's when none is named: they are read
   *  again, and their store addresses that did not load are tried again. */
  renewed(appIds?: readonly number[]): void;
  /** The network is back: the store addresses that did not load are tried again. */
  online(): void;
  /** Drops the listeners and ignores answers still on their way. Safe to call twice. */
  dispose(): void;
}

/** What `createArt` needs. */
export interface ArtConfig {
  /** Where art is read from, or null for none. */
  readonly source: ArtSource | null;
  /** Called with `art` and what a failed read threw, or with `art cache` and why its origins were
   *  refused; the others go on. */
  readonly onError?: (where: string, error: unknown) => void;
  /**
   * The store's images kept on the device: their origins and the platform, for the reader to open
   * the cache itself, or a cache the host opened. Ended with the reader.
   * @since 0.3.0
   */
  readonly artCache?: ArtCachePort;
  /** A cache the edition opened, read only while `artCache` is not given or its origins were
   *  refused, and then ended with the reader. */
  readonly images?: ArtCache;
  /**
   * Wall time, for the age of the images the reader's cache keeps; the system's when left out.
   * @since 0.3.0
   */
  readonly clock?: Pick<Clock, "now">;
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

const addressesIn = (list: unknown): readonly string[] =>
  Array.isArray(list) ? list.flatMap((url) => artAddress(url) ?? []) : [];

// The first screen's images come into memory once the start is quiet, then the old ones go.
function warmWhenIdle(images: ArtCache): void {
  const later = globalThis.requestIdleCallback ?? ((task: () => void) => setTimeout(task, 0));
  later(() => void images.warm(FIRST_SCREEN).then(() => images.expire()));
}

const readsOtherwise = (known: GameArt | undefined, art: GameArt) =>
  known !== undefined && JSON.stringify(known) !== JSON.stringify(art);

function forgetAsked(asked: Set<number>, apps: ReadonlySet<number> | undefined): void {
  if (!apps) asked.clear();
  else for (const appId of apps) asked.delete(appId);
}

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
  const shown = new Map<string, string>();
  const misses = missesBook(config.source?.fromStore?.bind(config.source) ?? remote);
  const images = cacheInUse({
    artCache: config.artCache,
    images: config.images,
    clock: config.clock ?? systemClock,
    report,
  });
  if (images) warmWhenIdle(images);

  function keep(appId: number, read: number, found: GameArt): void {
    if (disposed || latest.get(appId) !== read) return;
    const art = {
      capsule: addressesIn(found?.capsule),
      icon: addressesIn(found?.icon),
      header: addressesIn(found?.header),
    };
    if (readsOtherwise(state.get().art[appId], art)) forgetShown(appId);
    state.set({ art: { ...state.get().art, [appId]: art } });
  }

  // An image the user just set comes before the one that loaded last, which is still a candidate.
  function forgetShown(appId: number): void {
    for (const key of [...shown.keys()]) if (key.startsWith(`${appId} `)) shown.delete(key);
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
    renewed(appIds) {
      const apps = appIds?.length ? new Set(appIds) : undefined;
      misses.forgetStore(apps);
      forgetAsked(asked, apps);
    },
    online: () => misses.forgetStore(),
    loaded(appId, kind, address) {
      shown.set(`${appId} ${kind}`, address);
      images?.keep(address);
    },
    lastLoaded: (appId, kind) => shown.get(`${appId} ${kind}`),
    missed: (appId, address) => misses.add(appId, address),
    untried: (addresses) => addresses.filter((address) => !misses.has(address)),
    held: (address) => images?.peek(address) ?? address,
    dispose() {
      disposed = true;
      images?.end();
      shown.clear();
      misses.clear();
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
  /** Whether an address is the store's, which a renewal or the network's return may fix; every
   *  http or https address when left out. */
  fromStore?(address: string): boolean;
}

// About the pictures of a first screen.
const FIRST_SCREEN = 64;

// Enough for every picture of a large library; the oldest goes first.
const MISSES_KEPT = 2_000;

const remote = (address: string) => /^https?:/i.test(address);

// The addresses that did not load, each with its app, oldest first.
function missesBook(isStore: (address: string) => boolean) {
  const misses = new Map<string, number>();
  const forget = (keep: (address: string, appId: number) => boolean) => {
    for (const [address, appId] of misses) if (!keep(address, appId)) misses.delete(address);
  };
  return {
    add(appId: number, address: string) {
      misses.delete(address);
      misses.set(address, appId);
      if (misses.size > MISSES_KEPT) misses.delete(misses.keys().next().value ?? address);
    },
    has: (address: string) => misses.has(address),
    forgetStore(apps?: ReadonlySet<number>) {
      forget((address, appId) => !isStore(address) || (apps !== undefined && !apps.has(appId)));
    },
    clear: () => misses.clear(),
  };
}
