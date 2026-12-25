// The art cache's platform as a page has it: what it takes of the page, what it leaves out, and
// the cache the art reader opens over it.
import { ART_LIMITS } from "@shelveslabs/data/art";
import { memoryArtPorts } from "@shelveslabs/data/testing";
import { describe, expect, it } from "vitest";
import { artPlatform, createArt } from "../../src/presentation/index";
import { flush } from "../helpers";

const STORE = "https://images.example.com";
const cover = (n: number) => `${STORE}/covers/${n}.jpg`;

// A page whose objects are the memory platform's, each telling the page it was called on.
function memoryPage() {
  const memory = memoryArtPorts();
  const calledOn: unknown[] = [];
  type Image = Parameters<typeof memory.respond>[0];
  class Response {
    constructor(image: Image, init: { headers: Record<string, string> }) {
      Object.assign(this, memory.respond(image, init.headers));
    }
  }
  const page = {
    fetch(this: unknown, address: string, init: { credentials: "omit" }) {
      calledOn.push(this);
      return memory.fetch(address, init);
    },
    URL: memory.urls,
    Response,
    caches: memory.boxes,
    setTimeout(this: unknown, call: () => void, milliseconds: number) {
      calledOn.push(this);
      memory.later(call, milliseconds);
      return 1;
    },
  };
  const reader = () =>
    createArt({ source: null, artCache: { origins: [STORE], platform: artPlatform(page) } });
  return { memory, page, calledOn, reader };
}

describe("the art cache's platform as a page has it", () => {
  it("is none on a page without a download, object addresses or responses", () => {
    const { page } = memoryPage();
    expect(artPlatform({})).toBeUndefined();
    expect(artPlatform({ ...page, fetch: undefined })).toBeUndefined();
    expect(artPlatform({ ...page, URL: undefined })).toBeUndefined();
    expect(artPlatform({ ...page, URL: { createObjectURL: () => "" } })).toBeUndefined();
    expect(artPlatform({ ...page, Response: undefined })).toBeUndefined();
  });

  it("leaves out the boxes and the timer a page lacks", () => {
    const { page } = memoryPage();
    const whole = artPlatform(page);
    expect(Object.keys(whole ?? {}).sort()).toEqual(["boxes", "fetch", "later", "respond", "urls"]);
    expect(whole?.boxes).toBe(page.caches);
    const bare = artPlatform({ ...page, caches: undefined, setTimeout: undefined });
    expect(Object.keys(bare ?? {}).sort()).toEqual(["fetch", "respond", "urls"]);
  });

  it("gives the cache the reader opens the page's download and boxes", async () => {
    const { memory, calledOn, page, reader } = memoryPage();
    memory.serve(cover(1), 1000);
    const first = reader();
    first.loaded(1, "capsule", cover(1));
    await flush();
    expect(first.held(cover(1))).toMatch(/^blob:/);
    expect(memory.kept("data-art-1")).toEqual([cover(1)]);
    first.dispose();
    const again = reader();
    again.loaded(1, "capsule", cover(1));
    await flush();
    expect(again.held(cover(1))).toMatch(/^blob:/);
    expect(memory.downloads).toEqual([cover(1)]);
    expect(calledOn[0]).toBe(page);
    again.dispose();
  });

  it("frees by the page's timer the address of an image that left memory", async () => {
    const { memory, calledOn, page, reader } = memoryPage();
    const art = reader();
    for (let n = 0; n <= ART_LIMITS.held; n++) {
      memory.serve(cover(n), 10);
      art.loaded(n, "capsule", cover(n));
    }
    await flush();
    expect(memory.live()).toHaveLength(ART_LIMITS.held + 1);
    memory.flush();
    expect(memory.live()).toHaveLength(ART_LIMITS.held);
    expect(calledOn.every((on) => on === page)).toBe(true);
    art.dispose();
  });
});
