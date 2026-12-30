// The cache of the store's art for one art reader: the one the reader opens from the origins and
// the platform an edition gives, or the one the edition gives ready. The data library refuses an
// origin that is more than a scheme and a host, and the cache then counts as left out.
import { openArt } from "@shelveslabs/data/art";
import type { Clock } from "../index";

/** An image's bytes as the place holds them. */
interface ArtImage {
  readonly size: number;
  /** The media type, such as `image/jpeg`. */
  readonly type: string;
}

/** A response, read for whether it succeeded, its headers and its body. */
interface ArtResponse {
  readonly ok: boolean;
  readonly headers: { get(name: string): string | null };
  blob(): Promise<ArtImage>;
}

/** One box of responses on disk, by address. */
interface ArtBox {
  match(address: string): Promise<ArtResponse | undefined>;
  put(address: string, response: ArtResponse): Promise<void>;
  delete(address: string): Promise<boolean>;
  keys(): Promise<readonly { readonly url: string }[]>;
}

/**
 * What a place gives the art cache the reader opens: its download, its object addresses and its
 * responses, and where it has them its boxes on disk and a timer. A page's own `fetch`, `URL`,
 * `Response`, `caches` and `setTimeout` do each part.
 * @since 0.3.0
 */
export interface ArtPlatform {
  /** Downloads an image, without credentials. */
  readonly fetch: (address: string, init: { readonly credentials: "omit" }) => Promise<ArtResponse>;
  /** Gives an address to an image held in memory, and frees it. */
  readonly urls: {
    createObjectURL(image: ArtImage): string;
    revokeObjectURL(address: string): void;
  };
  /** Makes a response that carries an image and headers, to keep in a box. */
  readonly respond: (image: ArtImage, headers: Readonly<Record<string, string>>) => ArtResponse;
  /** The named boxes on disk; without them the art is held in memory only. */
  readonly boxes?: {
    open(name: string): Promise<ArtBox>;
    delete(name: string): Promise<boolean>;
  };
  /** Calls a function after a delay; without it an address is freed as soon as its image goes. */
  readonly later?: (call: () => void, milliseconds: number) => void;
}

/** What a call of an art cache answers: its value, or that it failed. */
type ArtAnswer<T = undefined> = { readonly ok: true; readonly value: T } | { readonly ok: false };

/**
 * An open cache of the store's art: images held in memory and kept on the device.
 * @since 0.3.0
 */
export interface ArtCache {
  /** The address that draws an image held in memory, at once; none while it is not held. */
  peek(address: string): string | undefined;
  /** The address to draw an image by: its copy's once the cache holds one, else the address
   *  itself. Never rejects. */
  ask(address: string): Promise<string>;
  /** Keeps an image in the background. */
  keep(address: string): void;
  /** Holds the newest kept images in memory, up to `count`; answers how many. */
  warm(count?: number): Promise<number>;
  /** Removes the kept images that are too old or past the cache's limits; answers how many. */
  expire(): Promise<ArtAnswer<number>>;
  /** Lets go of every image, in memory and on the device. */
  clear(): Promise<ArtAnswer>;
  /** How many images the cache holds in memory and keeps on the device, and their bytes. */
  measure(): Promise<
    ArtAnswer<{
      readonly held: number;
      readonly heldBytes: number;
      readonly kept: number;
      readonly keptBytes: number;
    }>
  >;
  /** Lets go of the memory and stops: every later call gives the address back. */
  end(): void;
}

/**
 * The store's art kept on the device, in one of two forms: the origins its images come from, such
 * as `https://images.example.com`, with the place's platform or none where the place holds nothing,
 * for the art reader to open the cache itself; or a cache the place already opened.
 * @since 0.3.0
 */
export type ArtCachePort =
  | { readonly origins: readonly string[]; readonly platform: ArtPlatform | undefined }
  | { readonly cache: ArtCache };

type Opening = Extract<ArtCachePort, { origins: unknown }>;

// What the art reader chooses its cache from.
export interface CacheChoice {
  readonly artCache?: ArtCachePort;
  readonly images?: ArtCache;
  readonly clock: Pick<Clock, "now">;
  readonly report: (where: string, error: unknown) => void;
}

function opened(port: Opening, choice: CacheChoice): ArtCache | undefined {
  try {
    return openArt({ origins: port.origins, ports: port.platform, clock: choice.clock });
  } catch (error) {
    choice.report("art cache", error);
    return undefined;
  }
}

// The one `artCache` gives or opens; `images` without it, or in its place when its origins were
// refused.
export function cacheInUse(choice: CacheChoice): ArtCache | undefined {
  const { artCache, images } = choice;
  if (!artCache) return images;
  if ("cache" in artCache) return artCache.cache;
  return opened(artCache, choice) ?? images;
}
