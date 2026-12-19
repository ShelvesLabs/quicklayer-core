import { act } from "react";
import { describe, expect, it } from "vitest";
import { english } from "../../src/index";
import {
  createArt,
  type PlayingEngine,
  type PlayingNowFacts,
  PlayingNow,
  playingLines,
  playingNow,
  viewsInEnglish,
} from "../../src/presentation/index";
import { MINUTE } from "../../src/shared/time";
import { flush } from "../helpers";
import { startedEngine } from "./kit";
import { mount } from "./render";

const facts = (patch: Partial<PlayingNowFacts>): PlayingNowFacts => ({
  current: {
    appId: 7,
    name: "Example",
    start: 0,
    activeMs: 42 * MINUTE,
    uncertainMs: 0,
    startUncertain: false,
  },
  weekPlace: 1,
  weekMs: 42 * MINUTE,
  averageMs: null,
  battery: null,
  ...patch,
});

describe("playing now", () => {
  it("tells the running game's place in the week and its usual length", async () => {
    const { engine } = await startedEngine();
    const now = playingNow(engine);
    expect(now?.current.appId).toBe(engine.current()?.appId);
    expect(now?.weekPlace).toBeGreaterThanOrEqual(1);
    await engine.dispose();
  });

  it("is nothing while no game runs", () => {
    const idle = { current: () => null } as unknown as PlayingEngine;
    expect(playingNow(idle)).toBeNull();
  });

  it("leaves out what the history and the readings cannot tell", () => {
    expect(playingLines(facts({}), viewsInEnglish)).toEqual([]);
  });

  it("adds the place from the second session, the average and the battery used", () => {
    const lines = playingLines(
      facts({
        weekPlace: 3,
        averageMs: 90 * MINUTE,
        battery: { state: "discharge", from: 80, to: 62 },
      }),
      viewsInEnglish,
    );
    expect(lines).toEqual([
      english("explanation.current.place", { count: 3 }),
      "1.5 h a session on average",
      "Battery: used 18%",
    ]);
  });

  it("shows the battery used to two decimal places", () => {
    const lines = playingLines(
      facts({ battery: { state: "discharge", from: 80.456, to: 62.1 } }),
      viewsInEnglish,
    );
    expect(lines).toEqual(["Battery: used 18.36%"]);
  });

  it("says what was used on battery when the device charged in between", () => {
    const lines = playingLines(
      facts({ battery: { state: "charge", from: 80, to: 72, used: 17, usedMs: 1 } }),
      viewsInEnglish,
    );
    expect(lines).toEqual(["Battery: used 17% and charged in between"]);
  });

  it("says charging rather than a use while the device charged", () => {
    const lines = playingLines(
      facts({ battery: { state: "charge", from: 40, to: 55 } }),
      viewsInEnglish,
    );
    expect(lines).toEqual(["Battery: charging"]);
  });

  it("draws the running game as a wide card: its name, its time, the week's and the library's", async () => {
    const { engine } = await startedEngine();
    const name = engine.current()?.name ?? "";
    const view = await mount(
      <PlayingNow engine={engine} t={viewsInEnglish} clientPlaytime={async () => 600} />,
    );
    await act(flush);
    const card = view.container.querySelector(".sh-media-card");
    expect(card?.getAttribute("data-sh-size")).toBe("featured");
    expect(card?.querySelector(".sh-media-card__title")?.textContent).toBe(name);
    expect(card?.querySelector(".sh-media-card__caption")?.textContent).toMatch(/so far$/);
    const lines = card?.querySelector(".sh-media-card__desc")?.textContent ?? "";
    expect(lines).toMatch(/ this week/);
    expect(lines).toContain("In your library: 10 h on every device");
    await view.unmount();
    await engine.dispose();
  });

  it("shows the game's wide art first, then its cover, from the art the reader knows", async () => {
    const { engine } = await startedEngine();
    const appId = engine.current()?.appId ?? 0;
    const art = createArt({
      source: {
        read: async () => ({ capsule: ["cover.png"], icon: ["icon.png"], header: ["wide.png"] }),
      },
    });
    const view = await mount(<PlayingNow engine={engine} t={viewsInEnglish} art={art} />);
    await act(flush);
    const image = () => view.container.querySelector("img")?.getAttribute("src");
    expect(image()).toBe("wide.png");
    act(() => art.missed(appId, "wide.png"));
    await view.unmount();
    const again = await mount(<PlayingNow engine={engine} t={viewsInEnglish} art={art} />);
    await act(flush);
    expect(again.container.querySelector("img")?.getAttribute("src")).toBe("cover.png");
    await again.unmount();
    art.dispose();
    await engine.dispose();
  });
});
