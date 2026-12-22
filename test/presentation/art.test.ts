import type { ArtStore } from "@shelveslabs/data/art";
import { describe, expect, it } from "vitest";
import { artAddress, createArt, type GameArt } from "../../src/presentation/index";
import { flush } from "../helpers";

describe("art", () => {
  it("keeps only image addresses the cards may load", () => {
    const kept = [
      "/assets/1/icon.jpg",
      " https://cdn.example/a.png ",
      "blob:abc",
      "data:image/png;base64,AA",
      "//cdn.example/a.png",
      "javascript:alert(1)",
      "data:text/html,x",
      "",
      7,
    ].map(artAddress);
    expect(kept).toEqual([
      "/assets/1/icon.jpg",
      "https://cdn.example/a.png",
      "blob:abc",
      "data:image/png;base64,AA",
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("reads each game once per drawing and ignores an answer after dispose", async () => {
    const reads: number[] = [];
    const answers: ((art: GameArt) => void)[] = [];
    const errors: string[] = [];
    const art = createArt({
      source: {
        read: (appId) => {
          reads.push(appId);
          if (appId === 3) return Promise.reject(new Error("gone"));
          return new Promise((resolve) => answers.push(resolve));
        },
      },
      onError: (where) => errors.push(where),
    });
    art.request([1, 2, 1, 3]);
    art.request([2]);
    answers[0]?.({ capsule: ["/c.jpg"], icon: ["/i.jpg"] });
    await flush();
    expect(reads).toEqual([1, 2, 3]);
    expect(art.state.get().art).toEqual({
      1: { capsule: ["/c.jpg"], icon: ["/i.jpg"], header: [] },
    });
    expect(errors).toEqual(["art"]);
    art.drawingEnded();
    art.request([1]);
    expect(reads).toEqual([1, 2, 3, 1]);
    art.dispose();
    answers[1]?.({ capsule: [], icon: [] });
    await flush();
    expect(Object.keys(art.state.get().art)).toEqual(["1"]);
  });

  it("remembers what loaded and what failed until the store's misses are forgotten", () => {
    const art = createArt({ source: null });
    const own = "https://steamloopback.host/customimages/1p.png?c=1";
    const store = "https://cdn.example/1/library.jpg";
    art.loaded(1, "capsule", own);
    art.missed(1, "/assets/1/icon.jpg");
    art.missed(1, store);
    art.missed(2, "https://cdn.example/2/library.jpg");
    expect(art.lastLoaded(1, "capsule")).toBe(own);
    expect(art.lastLoaded(1, "icon")).toBeUndefined();
    expect(art.untried(["/assets/1/icon.jpg", store, own])).toEqual([own]);
    art.renewed([1]);
    expect(art.untried(["/assets/1/icon.jpg", store])).toEqual([store]);
    expect(art.untried(["https://cdn.example/2/library.jpg"])).toEqual([]);
    art.online();
    expect(art.untried(["https://cdn.example/2/library.jpg"])).toHaveLength(1);
    art.dispose();
    expect(art.lastLoaded(1, "capsule")).toBeUndefined();
  });

  it("forgets what loaded for a game once its art reads otherwise", async () => {
    const copy = "/assets/1/library.jpg";
    let capsule = [copy];
    const art = createArt({ source: { read: async () => ({ capsule, icon: [] }) } });
    art.request([1, 2]);
    await flush();
    art.loaded(1, "capsule", copy);
    art.loaded(2, "capsule", copy);
    art.drawingEnded();
    art.request([1]);
    await flush();
    expect(art.lastLoaded(1, "capsule")).toBe(copy);
    capsule = ["/customimages/1p.png?v=2", copy];
    art.drawingEnded();
    art.request([1]);
    await flush();
    expect(art.lastLoaded(1, "capsule")).toBeUndefined();
    expect(art.lastLoaded(2, "capsule")).toBe(copy);
  });

  it("asks the source which addresses are the store's and keeps the newest misses", () => {
    const art = createArt({
      source: {
        read: async () => ({ capsule: [], icon: [] }),
        fromStore: (a) => a.startsWith("/store/"),
      },
    });
    art.missed(1, "/store/a.jpg");
    art.missed(1, "https://steamloopback.host/assets/1/a.jpg");
    art.renewed();
    expect(art.untried(["/store/a.jpg", "https://steamloopback.host/assets/1/a.jpg"])).toEqual([
      "/store/a.jpg",
    ]);
    for (let i = 0; i < 2_001; i++) art.missed(3, `/x/${i}.jpg`);
    expect(art.untried(["/x/0.jpg", "/x/1.jpg", "/x/2000.jpg"])).toEqual(["/x/0.jpg"]);
  });

  it("reads again the apps a renewal names, and every app without a name", async () => {
    const reads: number[] = [];
    const art = createArt({
      source: {
        read: async (appId) => {
          reads.push(appId);
          return { capsule: [], icon: [] };
        },
      },
    });
    art.request([1, 2]);
    art.renewed([2]);
    art.request([1, 2]);
    art.renewed();
    art.request([1]);
    await flush();
    expect(reads).toEqual([1, 2, 2, 1]);
  });

  it("draws the store's images from memory, keeps what loads and warms them when the start is quiet", async () => {
    const { images, calls } = fakeImages({ "https://cdn.example/1.jpg": "blob:one" });
    const art = createArt({ source: null, images });
    expect(art.held("https://cdn.example/1.jpg")).toBe("blob:one");
    expect(art.held("/assets/1/icon.jpg")).toBe("/assets/1/icon.jpg");
    art.loaded(2, "icon", "https://cdn.example/2.jpg");
    await new Promise((done) => setTimeout(done, 5));
    art.dispose();
    expect(calls).toEqual(["keep https://cdn.example/2.jpg", "warm 64", "expire", "end"]);
  });
});

function fakeImages(held: Record<string, string>) {
  const calls: string[] = [];
  const images: ArtStore = {
    name: "test",
    peek: (address) => held[address],
    ask: async (address) => held[address] ?? address,
    keep: (address) => void calls.push(`keep ${address}`),
    warm: async (count) => {
      calls.push(`warm ${count}`);
      return 0;
    },
    expire: async () => {
      calls.push("expire");
      return { ok: true, value: 0 };
    },
    clear: async () => ({ ok: true, value: undefined }),
    measure: async () => ({ ok: true, value: { held: 0, heldBytes: 0, kept: 0, keptBytes: 0 } }),
    end: () => void calls.push("end"),
  };
  return { images, calls };
}
