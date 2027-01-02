import { ShProvider } from "@shelveslabs/ui";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { createStore, HOUR, type RankResult } from "../../src/index";
import {
  createArt,
  createDisplay,
  DEFAULT_DISPLAY,
  DEFAULT_SETTINGS,
  type GameNames,
  gameName,
  nameReading,
  OverlayCardRoot,
  OverlayCards,
  PanelContent,
  readGameNames,
  SETTINGS_DECLARATION,
  viewsInEnglish,
} from "../../src/presentation/index";
import { flush } from "../helpers";
import { session } from "../stats/plays";
import { languages, startedEngine } from "./kit";
import { settingsPort } from "./progress-kit";
import { mount } from "./render";
import { statsPage } from "./stats-page";

const NAME = ".sh-layer-card__name";

const always = () => true;
// Names that arrive shortly after another are drawn together.
const allDrawn = () => new Promise<void>((done) => setTimeout(done, 120));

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
    await allDrawn();
    expect(names.arrived?.get().count).toBe(2);
  });

  it("are read again where the read failed, once per retry, and no other", async () => {
    const read = vi.fn(async (appId: number): Promise<string | undefined> => {
      if (appId === 2) throw new Error("gone");
      return "";
    });
    const names = readGameNames(read, () => {});
    names(1);
    names(2);
    await flush();
    names(2);
    expect(read.mock.calls).toEqual([[1], [2]]);
    read.mockResolvedValueOnce("Birch Hollow");
    void names.retry?.(always);
    void names.retry?.(always);
    expect(names(2)).toBeUndefined();
    await flush();
    void names.retry?.(always);
    expect(read.mock.calls).toEqual([[1], [2], [2]]);
    expect([names(1), names(2)]).toEqual([undefined, "Birch Hollow"]);
  });

  // Names 0 to 19, whose first reads all failed, and the reads made since.
  async function manyFailed() {
    const onError = vi.fn();
    const answers: (() => void)[] = [];
    const asked: number[] = [];
    let fails = true;
    const names = readGameNames((appId) => {
      if (fails) return Promise.reject(new Error("gone"));
      asked.push(appId);
      return new Promise((_, reject) => answers.push(() => reject(new Error("gone again"))));
    }, onError);
    for (let appId = 0; appId < 20; appId++) names(appId);
    await flush();
    fails = false;
    onError.mockClear();
    const answerAll = async () => {
      while (answers.length > 0) {
        answers.shift()?.();
        await flush();
      }
    };
    return { names, onError, answers, asked, answerAll };
  }

  it("are read again a few at once, the last drawn first, with one failure told", async () => {
    const { names, onError, answers, asked, answerAll } = await manyFailed();
    for (const appId of [3, 8]) names(appId);
    void names.retry?.(always);
    await flush();
    expect(asked).toEqual([8, 3, 19, 18]);
    expect(answers).toHaveLength(4);
    void names.retry?.(always);
    await answerAll();
    expect(asked).toHaveLength(20);
    expect(onError).toHaveBeenCalledOnce();
  });

  it("stop being read again once a game starts, and go on the next time", async () => {
    const { names, asked, answerAll } = await manyFailed();
    let playing = false;
    void names.retry?.(() => !playing);
    playing = true;
    await answerAll();
    expect(asked).toHaveLength(4);
    void names.retry?.(always);
    await answerAll();
    expect(asked).toHaveLength(24);
  });

  it("give way to the app id where an edition answers an empty one", () => {
    expect(gameName({ appId: 3 }, viewsInEnglish, () => "")).toBe("App 3");
  });

  it("are on their way only where the sessions carry no name", () => {
    const names: GameNames = () => null;
    expect(nameReading({ appId: 3 }, names)).toBe(true);
    expect(nameReading({ appId: 3, name: "Moss Valley" }, names)).toBe(false);
    expect(nameReading({ appId: 3 })).toBe(false);
  });
});

describe("a name whose read failed", () => {
  const APP = 910001;

  // A reader that fails until told otherwise.
  function failingReads() {
    const read = vi.fn(async (): Promise<string> => Promise.reject(new Error("gone")));
    return { read, names: readGameNames(read, () => {}) };
  }

  /** The panel over an engine whose running game the test starts and ends. */
  async function hiddenGameIn(names: GameNames) {
    const { engine } = await startedEngine("week-of-play");
    const running = engine.current();
    const state = createStore(engine.state.get());
    let current: typeof running = null;
    const over = { ...engine, state, current: () => current };
    const port = settingsPort({ ...DEFAULT_SETTINGS, hiddenGames: String(APP) }).port;
    return {
      play: (on: boolean) =>
        act(async () => {
          current = on ? running : null;
          state.set({ revision: state.get().revision + 1 });
          await flush();
        }),
      async open() {
        const view = await mount(
          <ShProvider pluginId="panel" surface="qam">
            <PanelContent
              engine={over}
              settings={{ declaration: SETTINGS_DECLARATION, port, writable: true }}
              names={names}
              name="QuickLayer"
              locale="en-US"
              t={viewsInEnglish}
            />
          </ShProvider>,
        );
        await act(flush);
        return view;
      },
      dispose: () => engine.dispose(),
    };
  }

  it("is read again when the panel opens, and not before", async () => {
    const { read, names } = failingReads();
    const panel = await hiddenGameIn(names);
    const first = await panel.open();
    expect(first.container.textContent).toContain(`App ${APP}`);
    await panel.play(false);
    expect(read).toHaveBeenCalledOnce();
    await first.unmount();
    read.mockResolvedValueOnce("Birch Hollow");
    const second = await panel.open();
    await act(allDrawn);
    expect(read).toHaveBeenCalledTimes(2);
    expect(second.container.textContent).toContain("Birch Hollow");
    await second.unmount();
    await panel.dispose();
  });

  it("is left alone while a game runs, and read again once it ends", async () => {
    const { read, names } = failingReads();
    names(APP);
    await flush();
    const panel = await hiddenGameIn(names);
    await panel.play(true);
    const view = await panel.open();
    expect(read).toHaveBeenCalledOnce();
    read.mockResolvedValueOnce("Birch Hollow");
    await panel.play(false);
    expect(read).toHaveBeenCalledTimes(2);
    expect(view.container.textContent).toContain("Birch Hollow");
    await view.unmount();
    await panel.dispose();
  });

  it("is read again when the statistics open, and drawn as it arrives", async () => {
    const { read, names } = failingReads();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-06-17T15:00:00") });
    const play = session(APP, Date.now() - 2 * HOUR, 30);
    const first = await statsPage({ sessions: [play] }, { names });
    await act(flush);
    expect(first.c.textContent).toContain(`App ${APP}`);
    expect(read).toHaveBeenCalledOnce();
    await first.unmount();
    read.mockResolvedValueOnce("Birch Hollow");
    const second = await statsPage({ sessions: [play] }, { names });
    await act(allDrawn);
    expect(read).toHaveBeenCalledTimes(2);
    expect(second.c.textContent).toContain("Birch Hollow");
    await second.unmount();
    vi.useRealTimers();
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

  it("shows the app id where the name takes long, in its label too, and then the name", async () => {
    const { engine } = await startedEngine("week-of-play");
    const appId = engine.rankNow().cards[0]?.appId ?? 0;
    const cards = { ...engine, state: engine.state, rankNow: () => nameless(engine.rankNow()) };
    const { read, answer } = heldReads();
    vi.useFakeTimers();
    const view = await mount(
      <OverlayCardRoot
        engine={cards}
        display={createDisplay({ declared: DEFAULT_DISPLAY })}
        art={createArt({ source: { read: async () => ({ capsule: [], icon: [] }) } })}
        i18n={languages().i18n}
        names={readGameNames(read, () => {})}
      />,
    );
    const card = () => view.container.querySelector(".ql-card");
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(card()?.getAttribute("aria-label")).toBe("Loading the name");
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect(card()?.querySelector(NAME)?.textContent).toBe(`App ${appId}`);
    expect(card()?.getAttribute("aria-label")).not.toBe("Loading the name");
    await act(async () => {
      answer(appId, "Birch Hollow");
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(card()?.querySelector(NAME)?.textContent).toBe("Birch Hollow");
    vi.useRealTimers();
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
