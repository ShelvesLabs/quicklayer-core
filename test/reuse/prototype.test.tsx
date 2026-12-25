// A made-up edition that reaches the package only through its three entries, as an edition on a
// new platform would: one source, the edition's composition and one page.
import { readFileSync } from "node:fs";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  type CaptureSource,
  createEngine,
  createI18n,
  type Engine,
  fixedLocale,
  memoryKeyValue,
} from "../../src/index";
import {
  artPlatform,
  CATALOGS,
  createArt,
  PlayingNow,
  StatsPage,
} from "../../src/presentation/index";
import { manualTime, SCENARIOS, seedHistory } from "../../src/testing/index";
import { mount } from "../presentation/render";

// The platform's one source: a game that starts when the edition does and runs on.
function oneGameSource(): CaptureSource {
  return {
    id: "prototype:one-game",
    start(sink) {
      sink({ kind: "app.start", appId: 424242, name: "Lantern Keeper" });
      sink({ kind: "idle", state: "active" });
      return { stop: () => {} };
    },
  };
}

// The platform's page, as far as the store's art needs it: it downloads every image and has no
// boxes on disk.
const page = {
  fetch: async () => ({
    ok: true,
    headers: { get: () => null },
    blob: async () => ({ size: 3, type: "image/png" }),
  }),
  URL: { createObjectURL: () => "blob:lantern", revokeObjectURL: () => {} },
  Response: class {},
};
const COVER = "https://images.example.com/covers/424242.png";

function composeEdition() {
  const time = manualTime();
  const engine = createEngine({
    kv: memoryKeyValue(),
    storage: "memory",
    source: oneGameSource(),
    clock: time.clock,
    scheduler: time.scheduler,
    beforeCapture: (history, now) => seedHistory(history, SCENARIOS["week-of-play"], now),
  });
  const i18n = createI18n({ source: fixedLocale("en-US"), catalogs: CATALOGS });
  return { engine, i18n, time };
}

function Page(props: { engine: Engine; i18n: ReturnType<typeof composeEdition>["i18n"] }) {
  return (
    <>
      <PlayingNow engine={props.engine} t={props.i18n.t} />
      <StatsPage
        engine={props.engine}
        i18n={props.i18n}
        pluginId="prototype"
        name="Prototype"
        goBack={() => {}}
      />
    </>
  );
}

describe("an edition built on the public entries alone", () => {
  it("imports the package only through its entries", () => {
    const own = readFileSync(import.meta.filename, "utf8");
    const reached = [...own.matchAll(/from "(\.\.\/\.\.\/src\/[^"]+)"/g)].map((m) => m[1]);
    expect(new Set(reached)).toEqual(
      new Set(["../../src/index", "../../src/presentation/index", "../../src/testing/index"]),
    );
  });

  it("keeps the store's art with its own page and no import from the data library", async () => {
    const own = readFileSync(import.meta.filename, "utf8");
    expect(own).not.toMatch(/from "@shelveslabs\/data/);
    const art = createArt({
      source: null,
      artCache: { origins: ["https://images.example.com"], platform: artPlatform(page) },
    });
    art.loaded(424242, "capsule", COVER);
    await vi.waitFor(() => expect(art.held(COVER)).toBe("blob:lantern"));
    art.dispose();
  });

  it("records its source's play and ranks it first, on a manual clock", async () => {
    const { engine, i18n, time } = composeEdition();
    await engine.start();
    await act(async () => time.advance(20 * 60_000));
    expect(engine.current()?.appId).toBe(424242);
    expect(engine.rankNow().cards[0]?.appId).toBe(424242);
    i18n.dispose();
    await engine.dispose();
  });

  it("draws its page from the shared views", async () => {
    const { engine, i18n } = composeEdition();
    await act(() => engine.start());
    const view = await mount(<Page engine={engine} i18n={i18n} />);
    expect(view.container.textContent).toContain("Lantern Keeper");
    await view.unmount();
    i18n.dispose();
    await engine.dispose();
  });
});
