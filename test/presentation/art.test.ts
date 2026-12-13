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
});
