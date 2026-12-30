// The art reader's cache of the store's art: the one it opens from an edition's origins and
// platform, the one that comes ready, and the edition's own store when neither is given.
import { ART_LIMITS, type ArtPorts, type ArtStore } from "@shelveslabs/data/art";
import { memoryArtPorts } from "@shelveslabs/data/testing";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  type ArtCache,
  type ArtConfig,
  type ArtPlatform,
  createArt,
} from "../../src/presentation/index";
import { flush } from "../helpers";

const STORE = "https://images.example.com";
const BOX = "data-art-1";
const DAY = 24 * 60 * 60 * 1000;
const cover = (n: number) => `${STORE}/covers/${n}.jpg`;
const shown = expect.stringMatching(/^blob:/);

// A cache written with the port's type alone, telling each call.
function recordingCache(calls: string[]): ArtCache {
  return {
    peek(address) {
      calls.push(`peek ${address}`);
      return undefined;
    },
    async ask(address) {
      calls.push(`ask ${address}`);
      return address;
    },
    keep: (address) => void calls.push(`keep ${address}`),
    async warm(count) {
      calls.push(`warm ${count}`);
      return 0;
    },
    async expire() {
      calls.push("expire");
      return { ok: true, value: 0 };
    },
    async clear() {
      calls.push("clear");
      return { ok: true, value: undefined };
    },
    async measure() {
      calls.push("measure");
      return { ok: true, value: { held: 0, heldBytes: 0, kept: 0, keptBytes: 0 } };
    },
    end: () => void calls.push("end"),
  };
}

function place(platform = memoryArtPorts()) {
  let now = Date.parse("2026-10-15T15:00:00Z");
  const reader = (more: Partial<ArtConfig> = {}) =>
    createArt({
      source: null,
      artCache: { origins: [STORE], platform },
      clock: { now: () => now },
      ...more,
    });
  const pass = (ms: number) => {
    now += ms;
  };
  return { platform, reader, pass };
}

// Draws a picture from the address, as a card that loaded it does.
async function draw(art: ReturnType<typeof createArt>, n: number): Promise<void> {
  art.loaded(n, "capsule", cover(n));
  await flush();
}

describe("the cache the art reader opens", () => {
  it("keeps what a picture loaded, once, in the data library's box", async () => {
    const { platform, reader } = place();
    platform.serve(cover(1), 1000);
    const art = reader();
    expect(art.held(cover(1))).toBe(cover(1));
    await draw(art, 1);
    await draw(art, 1);
    expect(art.held(cover(1))).toEqual(shown);
    expect(art.held("https://other.example/1.jpg")).toBe("https://other.example/1.jpg");
    expect(platform.downloads).toEqual([cover(1)]);
    expect(platform.names()).toEqual([BOX]);
    expect(platform.kept(BOX)).toEqual([cover(1)]);
    art.dispose();
  });

  it("draws the address itself when its download fails", async () => {
    const { platform, reader } = place();
    const art = reader();
    await draw(art, 1);
    platform.serve(cover(2), 1000);
    platform.break("fetch");
    await draw(art, 2);
    expect([art.held(cover(1)), art.held(cover(2))]).toEqual([cover(1), cover(2)]);
    expect(platform.kept(BOX)).toEqual([]);
    art.dispose();
  });

  it("holds in memory no more than the data library's limit", async () => {
    const { platform, reader } = place();
    const art = reader();
    for (let n = 0; n <= ART_LIMITS.held; n++) {
      platform.serve(cover(n), 10);
      art.loaded(n, "capsule", cover(n));
    }
    await flush();
    expect(platform.kept(BOX)).toHaveLength(ART_LIMITS.held + 1);
    expect(art.held(cover(0))).toBe(cover(0));
    expect(art.held(cover(ART_LIMITS.held))).toEqual(shown);
    platform.flush();
    expect(platform.live()).toHaveLength(ART_LIMITS.held);
    art.dispose();
  });

  it("shows without the network what an earlier reader kept", async () => {
    const { platform, reader } = place();
    platform.serve(cover(1), 1000);
    const first = reader();
    await draw(first, 1);
    first.dispose();
    platform.break("fetch");
    const second = reader();
    await flush();
    expect(second.held(cover(1))).toEqual(shown);
    expect(platform.downloads).toEqual([cover(1)]);
    second.dispose();
  });

  it("ages what it keeps by the clock it is given", async () => {
    const { platform, reader, pass } = place();
    platform.serve(cover(1), 1000);
    const first = reader();
    await draw(first, 1);
    first.dispose();
    pass(ART_LIMITS.freshFor + DAY);
    const second = reader();
    await draw(second, 1);
    expect(platform.downloads).toEqual([cover(1), cover(1)]);
    second.dispose();
    pass(ART_LIMITS.keptFor + DAY);
    const third = reader();
    await flush();
    expect(platform.kept(BOX)).toEqual([]);
    third.dispose();
  });

  it("ends with the reader", async () => {
    const { platform, reader } = place();
    platform.serve(cover(1), 1000);
    const art = reader();
    await draw(art, 1);
    art.dispose();
    platform.flush();
    expect(platform.live()).toEqual([]);
    expect(art.held(cover(1))).toBe(cover(1));
  });

  it("passes every address through where the place holds nothing", async () => {
    const art = createArt({ source: null, artCache: { origins: [STORE], platform: undefined } });
    await draw(art, 1);
    expect(art.held(cover(1))).toBe(cover(1));
    art.dispose();
  });
});

describe("the cache the art reader is given", () => {
  it("takes the data library's store and platform as they are", () => {
    expectTypeOf<ArtStore>().toExtend<ArtCache>();
    expectTypeOf<ArtPorts>().toExtend<ArtPlatform>();
    expectTypeOf<ArtPlatform>().toExtend<ArtPorts>();
  });

  it("uses a ready cache as it is, and ends it", async () => {
    const calls: string[] = [];
    const art = createArt({ source: null, artCache: { cache: recordingCache(calls) } });
    expect(art.held(cover(1))).toBe(cover(1));
    await draw(art, 1);
    art.dispose();
    expect(calls).toEqual([`peek ${cover(1)}`, `keep ${cover(1)}`, "warm 64", "expire", "end"]);
  });

  it("leaves the edition's store alone beside the art cache", async () => {
    const calls: string[] = [];
    const { platform, reader } = place();
    platform.serve(cover(1), 1000);
    const art = reader({ images: recordingCache(calls) });
    await draw(art, 1);
    expect(art.held(cover(1))).toEqual(shown);
    art.dispose();
    expect(calls).toEqual([]);
  });

  it("reads the edition's store when the origins are refused, and tells it once", async () => {
    const calls: string[] = [];
    const told: string[] = [];
    const art = createArt({
      source: null,
      artCache: { origins: [`${STORE}/covers`], platform: memoryArtPorts() },
      images: recordingCache(calls),
      onError: (where, error) => told.push(`${where}: ${String(error)}`),
    });
    await draw(art, 1);
    art.dispose();
    expect(told).toEqual([expect.stringMatching(/^art cache: .*bad-value/)]);
    expect(calls).toEqual([`keep ${cover(1)}`, "warm 64", "expire", "end"]);
  });

  it("draws every address as it is with refused origins and no store", async () => {
    const told: string[] = [];
    const art = createArt({
      source: null,
      artCache: { origins: ["images"], platform: memoryArtPorts() },
      onError: (where) => told.push(where),
    });
    await draw(art, 1);
    expect(art.held(cover(1))).toBe(cover(1));
    expect(told).toEqual(["art cache"]);
    art.dispose();
  });
});
