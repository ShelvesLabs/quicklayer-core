import { act } from "react";
import { vi } from "vitest";
import {
  type AccountScope,
  createEngine,
  createStore,
  type EngineState,
  localDay,
  memoryKeyValue,
  type PlayHistory,
  type Session,
  systemClock,
} from "../../src/index";
import { StatsPage, type StatsEngine, type StatsPageProps } from "../../src/presentation/index";
import { manualTime } from "../../src/testing/index";
import { holding } from "../history/changes";
import { DEVICE } from "../stats/plays";
import { languages } from "./kit";
import { click, mount } from "./render";

/** The page over a history given whole, read at the time the test's clock shows. */
export async function statsPage(
  view: Partial<PlayHistory>,
  props: Partial<StatsPageProps> = {},
  accounts: readonly string[] = [],
) {
  const history: PlayHistory = { device: DEVICE, sessions: [], open: [], daily: [], ...view };
  const state = createStore({
    ready: true,
    revision: 1,
    account: accounts[0] ?? null,
    accountNames: {},
    scope: "signed-in",
    retentionDays: 90,
    historyDays: 730,
  } as Partial<EngineState> as EngineState);
  const historyView = vi.fn(() => ({ now: Date.now(), view: history }));
  const engine = {
    state,
    accounts: () => accounts,
    chooseScope: async (scope: AccountScope) => state.set({ scope }),
    correct: vi.fn(async () => true),
    previewRevision: vi.fn(() => ({ ok: true, crosses: [] })),
    revise: vi.fn(async () => ({ ok: true, revision: "r1", crosses: [] })),
    setGameState: vi.fn(async () => true),
    setNote: vi.fn(async () => true),
    current: () => null,
    today: () => localDay(Date.now(), { now: Date.now(), tzOffsetMin: systemClock.tzOffsetMin }),
    historyView,
  } as unknown as StatsEngine;
  return { ...(await shown(engine, props)), historyView, state };
}

/**
 * The page over an engine that keeps the sessions given whole and changes them as the page asks,
 * read at the time the test's clock shows.
 */
export async function changingPage(
  sessions: readonly Session[],
  props: Partial<StatsPageProps> = {},
  more: Record<string, unknown> = {},
) {
  const engine = createEngine({
    kv: memoryKeyValue(holding(sessions, more)),
    storage: "memory",
    source: null,
    clock: systemClock,
    scheduler: manualTime().scheduler,
    data: { restorePoints: memoryKeyValue() },
  });
  await act(() => engine.start());
  return shown(engine, props);
}

/** The page over an engine a test made changes with before the page opened. */
export const pageOver = <E extends StatsEngine>(engine: E, props: Partial<StatsPageProps> = {}) =>
  shown(engine, props);

/** The page drawn over an engine, with what a test presses and reads on it. */
async function shown<E extends StatsEngine>(engine: E, props: Partial<StatsPageProps>) {
  const goBack = vi.fn();
  const { i18n, change } = languages();
  const page = await mount(
    <StatsPage engine={engine} i18n={i18n} name="QuickLayer" goBack={goBack} {...props} />,
  );
  const c = page.container;
  const all = (selector: string) => [...c.querySelectorAll<HTMLElement>(selector)];
  const holding = (selector: string, text: string) =>
    all(selector).find((el) => el.textContent?.includes(text));
  return {
    c,
    engine,
    goBack,
    all,
    /** Switches the language the page is written in. */
    language: change,
    unmount: page.unmount,
    texts: (selector: string) => all(selector).map((el) => el.textContent),
    press: (selector: string, text: string) => click(holding(selector, text)),
    tab: (name: string) => click(holding(".sh-pill-tab", name)),
    step: (name: string) => click(c.querySelector(`[aria-label="${name}"]`)),
    period: () => c.querySelector(".sh-page__extra")?.textContent,
    choose: async (chip: string, option: string) => {
      await click(holding(".sh-chip", chip));
      await click(holding("[role=option]", option));
    },
    cancel: () =>
      act(async () => {
        c.querySelector(".ql-level")?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
      }),
  };
}
