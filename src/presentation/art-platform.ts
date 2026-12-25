// The platform of the store's art as a page has it: its download, its object addresses and its
// responses, with the boxes on disk and the timer where the page has them. Each one is called on
// the page itself, the way the page's own code calls it.
import type { ArtPlatform } from "./art-cache";

type Image = Parameters<ArtPlatform["respond"]>[0];
type Kept = ReturnType<ArtPlatform["respond"]>;

interface Page {
  fetch: ArtPlatform["fetch"];
  URL: Partial<ArtPlatform["urls"]>;
  Response: new (body: Image, init: { headers: Record<string, string> }) => Kept;
  caches: NonNullable<ArtPlatform["boxes"]>;
  setTimeout(call: () => void, milliseconds: number): unknown;
}

const downloads = ({ fetch, URL: urls, Response }: Partial<Page>) =>
  Boolean(fetch && urls?.createObjectURL && urls.revokeObjectURL && Response);

/**
 * The platform of the art cache's open form, made of a page's own `fetch`, `URL` and `Response`,
 * with its `caches` and `setTimeout` where it has them; none when one of the first three is
 * missing, so the cache then passes every address through.
 * @since 0.3.0
 * @example
 * const artCache = { origins: ["https://images.example.com"], platform: artPlatform(page) };
 */
export function artPlatform(page: object): ArtPlatform | undefined {
  const place = page as Page;
  if (!downloads(place)) return undefined;
  return {
    fetch: (address, init) => place.fetch(address, init),
    urls: place.URL as ArtPlatform["urls"],
    respond: (image, headers) => new place.Response(image, { headers: { ...headers } }),
    ...(place.caches ? { boxes: place.caches } : {}),
    ...(place.setTimeout
      ? { later: (call, milliseconds) => void place.setTimeout(call, milliseconds) }
      : {}),
  };
}
