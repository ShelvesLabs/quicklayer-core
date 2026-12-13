import { describe, expect, it } from "vitest";
import { english } from "../../src/index";
import {
  type PlayingEngine,
  type PlayingNowFacts,
  PlayingNow,
  playingLines,
  playingNow,
  viewsInEnglish,
} from "../../src/presentation/index";
import { MINUTE } from "../../src/shared/time";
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

  it("says charging rather than a use while the device charged", () => {
    const lines = playingLines(
      facts({ battery: { state: "charge", from: 40, to: 55 } }),
      viewsInEnglish,
    );
    expect(lines).toEqual(["Battery: charging"]);
  });

  it("draws the running game with its time under the block's title", async () => {
    const { engine } = await startedEngine();
    const name = engine.current()?.name ?? "";
    const view = await mount(<PlayingNow engine={engine} t={viewsInEnglish} />);
    expect(view.container.textContent).toContain("Now playing");
    expect(view.container.textContent).toContain(name);
    await view.unmount();
    await engine.dispose();
  });
});
