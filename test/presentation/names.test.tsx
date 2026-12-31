import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import type { RankResult } from "../../src/index";
import {
  createArt,
  createDisplay,
  DEFAULT_DISPLAY,
  type GameNames,
  nameReading,
  OverlayCardRoot,
  OverlayCards,
  readGameNames,
} from "../../src/presentation/index";
import { flush } from "../helpers";
import { languages, startedEngine } from "./kit";
import { mount } from "./render";

const NAME = ".sh-layer-card__name";

const nameless = (result: RankResult): RankResult => ({
  ...result,
  cards: result.cards.map(({ name: _name, ...card }) => card),
});

// A read the test answers by hand, one game at a time.
function heldReads() {
  const answers = new Map<number, (name: string | undefined) => void>();
  const read = (appId: number) =>
    new Promise<string | undefined>((resolve) => answers.set(appId, resolve));
  const answer = (appId: number, name: string | undefined) => answers.get(appId)?.(name);
  return { read, answer, asked: () => [...answers.keys()] };
}

describe("the client's names", () => {
  it("are read once per game, null until each arrives", async () => {
    const { read, answer, asked } = heldReads();
    const names = readGameNames(read, () => {});
    expect(names(7)).toBeNull();
    expect(names(7)).toBeNull();
    expect(asked()).toEqual([7]);
    answer(7, "Birch Hollow");
    await flush();
    expect(names(7)).toBe("Birch Hollow");
    expect(names.arrived?.get().count).toBe(1);
  });

  it("leave a game unnamed for an empty name or a failed read", async () => {
    const onError = vi.fn();
    const names = readGameNames(
      async (appId) => (appId === 1 ? "" : Promise.reject(new Error("gone"))),
      onError,
    );
    names(1);
    names(2);
    await flush();
    expect([names(1), names(2)]).toEqual([undefined, undefined]);
    expect(onError).toHaveBeenCalledOnce();
    expect(names.arrived?.get().count).toBe(2);
  });

  it("are on their way only where the sessions carry no name", () => {
    const names: GameNames = () => null;
    expect(nameReading({ appId: 3 }, names)).toBe(true);
    expect(nameReading({ appId: 3, name: "Moss Valley" }, names)).toBe(false);
    expect(nameReading({ appId: 3 })).toBe(false);
  });
});

describe("a card whose name is on its way", () => {
  it("holds the name's place, with no app id in it", async () => {
    const { engine } = await startedEngine("week-of-play");
    const result = nameless(engine.rankNow());
    const view = await mount(<OverlayCards result={result} names={() => null} />);
    const card = view.container.querySelector(".ql-card");
    expect(card?.querySelector(`${NAME} .sh-skeleton`)).not.toBeNull();
    expect(card?.getAttribute("aria-label")).toBe("Loading the name");
    expect(view.container.textContent).not.toMatch(/App \d/);
    await view.unmount();
    await engine.dispose();
  });

  it("shows the name as soon as it arrives, with nothing else changing", async () => {
    const { engine } = await startedEngine("week-of-play");
    const first = engine.rankNow().cards[0];
    const cards = { ...engine, state: engine.state, rankNow: () => nameless(engine.rankNow()) };
    const { read, answer } = heldReads();
    const names = readGameNames(read, () => {});
    const view = await mount(
      <OverlayCardRoot
        engine={cards}
        display={createDisplay({ declared: DEFAULT_DISPLAY })}
        art={createArt({ source: { read: async () => ({ capsule: [], icon: [] }) } })}
        i18n={languages().i18n}
        names={names}
      />,
    );
    await act(flush);
    const name = () => view.container.querySelector(NAME);
    expect(name()?.querySelector(".sh-skeleton")).not.toBeNull();
    await act(async () => {
      answer(first?.appId ?? 0, "Birch Hollow");
      await flush();
    });
    expect(name()?.textContent).toBe("Birch Hollow");
    await view.unmount();
    await engine.dispose();
  });
});
