import { act } from "react";
import { describe, expect, it } from "vitest";
import {
  type AccountSource,
  type CaptureSink,
  type CaptureSource,
  createEngine,
  memoryKeyValue,
} from "../../src/index";
import {
  type ClientPlaytime,
  createArt,
  type GameNames,
  StatsPage,
  type StatsEngine,
} from "../../src/presentation/index";
import { DAY, MINUTE } from "../../src/shared/time";
import { flush, manualTime, T0 } from "../helpers";
import { languages, startedEngine } from "./kit";
import { byText, changeField, click, mount } from "./render";

function manualSource() {
  let sink: CaptureSink | null = null;
  const source: CaptureSource = {
    id: "manual",
    start(s) {
      sink = s;
      return {
        stop: () => {
          sink = null;
        },
      };
    },
  };
  return { source, emit: (...args: Parameters<CaptureSink>) => sink?.(...args) };
}

const settle = () => act(flush);

/** This morning: Alpha 10:00–11:00 and Beta 10:30–11:30 (thirty minutes shared), then Gamma
 *  running since 11:35: 115 minutes of play, 2 h to the half hour. */
async function boot(clientPlaytime?: ClientPlaytime, names?: GameNames, game?: number) {
  const time = manualTime(T0 - 2 * DAY);
  const src = manualSource();
  const engine = createEngine({
    kv: memoryKeyValue(),
    storage: "persistent",
    source: src.source,
    clock: time.clock,
    scheduler: time.scheduler,
  });
  await act(() => engine.start());
  time.advance(2 * DAY);
  const at = (minutes: number) => T0 - minutes * MINUTE;
  // With the client's names, the sessions carry none of their own.
  const named = (name: string) => (names ? {} : { name });
  src.emit({ kind: "app.start", appId: 1, ...named("Alpha") }, at(120));
  src.emit({ kind: "idle", state: "active" }, at(120));
  src.emit({ kind: "app.start", appId: 2, ...named("Beta") }, at(90));
  src.emit({ kind: "app.stop", appId: 1 }, at(60));
  src.emit({ kind: "app.stop", appId: 2 }, at(30));
  src.emit({ kind: "app.start", appId: 3, ...named("Gamma") }, at(25));
  await settle();
  const back: string[] = [];
  const { i18n, change } = languages();
  const view = await mount(
    <StatsPage
      engine={engine}
      i18n={i18n}
      pluginId="stats"
      name="QuickLayer"
      goBack={() => back.push("back")}
      clientPlaytime={clientPlaytime}
      names={names}
      game={game}
    />,
  );
  return { engine, view, back, change, c: view.container };
}

const tab = (c: HTMLElement, label: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-pill-tab")].find((b) => b.textContent?.includes(label));

const section = (c: HTMLElement, title: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-section")].find(
    (s) => s.querySelector(".sh-section__title")?.textContent === title,
  );

/** Each row's label, description and value, in the section titled `title`. */
const rows = (c: HTMLElement, title: string) =>
  [...(section(c, title)?.querySelectorAll(".sh-row") ?? [])].map((row) => [
    row.querySelector(".sh-row__label")?.textContent,
    row.querySelector(".sh-row__desc")?.textContent ?? "",
    row.querySelector(".sh-row__control")?.textContent,
  ]);

/** Each number's label and value, over one screen of the page. */
const metrics = (c: HTMLElement) =>
  [...c.querySelectorAll(".sh-metric")].map((el) => [
    el.querySelector(".sh-metric__label")?.textContent,
    el.querySelector(".sh-metric__value")?.textContent,
  ]);

/** Each game's line in the list: its name, its sessions with its share, and its time. */
const games = (c: HTMLElement) =>
  [...c.querySelectorAll(".sh-bar-list__item")].map((line) =>
    ["label", "meta", "value"].map(
      (part) => line.querySelector(`.sh-bar-list__${part}`)?.textContent,
    ),
  );

const gameLine = (c: HTMLElement, name: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-bar-list__item")].find(
    (line) => line.querySelector(".sh-bar-list__label")?.textContent === name,
  );

const rowLabeled = (c: HTMLElement, label: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-row")].find(
    (row) => row.querySelector(".sh-row__label")?.textContent === label,
  );

const backButton = (c: HTMLElement) => c.querySelector(".sh-page__header button");

describe("statistics page", () => {
  it("draws the shell, the period tabs and the running game; goes back", async () => {
    const { c, back, view, engine } = await boot();
    expect(c.querySelector(".sh-page__title")?.textContent).toBe("QuickLayer");
    const tabs = [...c.querySelectorAll(".sh-pill-tab")].map((b) => b.textContent);
    expect(tabs).toEqual(["Day", "Week", "Month", "Year", "Range"]);
    expect(c.querySelector(".sh-page__extra")?.textContent).toBe("Today");
    expect(byText(c, "25 min so far")).toBeDefined();
    await click(backButton(c));
    expect(back).toEqual(["back"]);
    await view.unmount();
    await engine.dispose();
  });

  it("draws each game's icon beside its name, its cover when the icon fails", async () => {
    const { engine } = await boot();
    const asked: number[] = [];
    const art = createArt({
      source: {
        read: async (appId) => {
          asked.push(appId);
          return { icon: [`/icon/${appId}.png`], capsule: [`/cover/${appId}.jpg`] };
        },
      },
    });
    const { i18n } = languages();
    const page = await mount(
      <StatsPage
        engine={engine}
        i18n={i18n}
        pluginId="stats"
        name="QuickLayer"
        goBack={() => {}}
        art={art}
      />,
    );
    await settle();
    const c = page.container;
    const pictures = () =>
      [...(section(c, "By game")?.querySelectorAll(".sh-bar-list__lead .ql-game-art") ?? [])].map(
        (el) => el.getAttribute("src"),
      );
    expect(asked.sort()).toEqual([1, 2, 3]);
    expect(pictures()).toEqual(["/icon/2.png", "/icon/1.png", "/icon/3.png"]);
    await act(async () => {
      section(c, "By game")?.querySelector("img")?.dispatchEvent(new Event("error"));
    });
    expect(pictures()[0]).toBe("/cover/2.jpg");
    await page.unmount();
    await engine.dispose();
  });

  it("keeps a box beside each name while no art is known", async () => {
    const { c, view, engine } = await boot();
    const boxes = c.querySelectorAll(".sh-bar-list span.ql-game-art");
    expect(boxes).toHaveLength(3);
    await view.unmount();
    await engine.dispose();
  });

  it("offers the last 90 days in a range from a retention of three months on", async () => {
    const { engine, view, c } = await boot();
    await click(tab(c, "Range"));
    const picks = () => rowLabeled(c, "Quick picks")?.textContent;
    expect(picks()).not.toContain("Last 90 days");
    engine.updateSettings({ retentionDays: 365 });
    await settle();
    expect(picks()).toContain("Last 90 days");
    await view.unmount();
    await engine.dispose();
  });

  it("totals the day, counting simultaneous games once", async () => {
    const { c, view, engine } = await boot();
    const totals = [
      ["Play time", "1 h 55 min"],
      ["Sessions", "3"],
      ["Days played", "1"],
      ["Games", "3"],
    ];
    expect(metrics(c)).toEqual(totals);
    expect(
      byText(c, "Some time is estimated · Time played at the same time counts once"),
    ).toBeDefined();
    expect(games(c)).toEqual([
      ["Beta", "1 session · 52%", "1 h 00 min"],
      ["Alpha", "1 session · 52%", "1 h 00 min"],
      ["Gamma", "1 session · 22%", "25 min"],
    ]);
    await click(tab(c, "Week"));
    expect(metrics(c)).toEqual(totals);
    await view.unmount();
    await engine.dispose();
  });

  it("names a game by the client when its sessions have no name, by its id when nothing does", async () => {
    const names = (appId: number) => ({ 1: "Alpha", 3: "Gamma" })[appId];
    const { c, view, engine } = await boot(undefined, names);
    expect(games(c).map(([label]) => label)).toEqual(["App 2", "Alpha", "Gamma"]);
    expect(rowLabeled(c, "Now playing")?.textContent).toContain("Gamma");
    await click(gameLine(c, "Alpha"));
    expect(c.querySelector(".sh-page__title")?.textContent).toBe("Alpha");
    await view.unmount();
    await engine.dispose();
  });

  it("opens a game's sessions and corrects one", async () => {
    const { c, view, engine } = await boot();
    await click(gameLine(c, "Alpha"));
    expect(c.querySelector(".sh-page__title")?.textContent).toBe("Alpha");
    expect(rows(c, "Sessions")).toEqual([
      [
        "Thu, Oct 15, 10:00 AM",
        "Observed · This device · No account · No battery reading",
        "1 h 00 min",
      ],
    ]);
    await click(rowLabeled(c, "Thu, Oct 15, 10:00 AM")?.querySelector(".sh-row__main"));
    expect(byText(c, "Edit session")).toBeDefined();
    await changeField(c.querySelectorAll(".sh-stepped")[2], "ArrowLeft");
    await click(byText(c, "Save")?.closest("button"));
    await settle();
    expect(rows(c, "Sessions")[0]).toEqual([
      "Thu, Oct 15, 10:00 AM",
      "Corrected (observed 1 h 00 min) · This device · No account · No battery reading",
      "55 min",
    ]);
    await click(backButton(c));
    expect(c.querySelector(".sh-page__title")?.textContent).toBe("QuickLayer");
    await view.unmount();
    await engine.dispose();
  });

  it("opens on one game's sessions when asked, and back from them leaves the page", async () => {
    const { c, view, engine, back } = await boot(undefined, undefined, 1);
    expect(c.querySelector(".sh-page__title")?.textContent).toBe("Alpha");
    expect(rows(c, "Sessions")).toHaveLength(1);
    await click(backButton(c));
    expect(back).toEqual(["back"]);
    await view.unmount();
    await engine.dispose();
  });

  it("shows the client's own total apart, never in the totals", async () => {
    const { c, view, engine } = await boot(async (appId) => (appId === 1 ? 7200 : undefined));
    await click(gameLine(c, "Alpha"));
    await settle();
    expect(rows(c, "All the time you have")).toEqual([
      ["Sum of the sessions", "In the history since October 15, 2026", "1 h 00 min"],
      ["In your library", "The client's own total, on every device", "120 h"],
    ]);
    expect(rowLabeled(c, "Play time")?.querySelector(".sh-row__control")?.textContent).toBe(
      "1 h 00 min",
    );
    await click(backButton(c));
    await click(gameLine(c, "Beta"));
    await settle();
    expect(c.textContent).not.toContain("In your library");
    await view.unmount();
    await engine.dispose();
  });

  it("draws its texts in the active language and follows a change", async () => {
    const { c, view, engine, change } = await boot();
    await change("pt-BR");
    expect(tab(c, "Dia")).toBeDefined();
    expect(metrics(c)[0]?.[0]).toBe("Tempo de jogo");
    await view.unmount();
    await engine.dispose();
  });
});

describe("the battery in a period's totals", () => {
  it("sums what the sessions on battery used, and says nothing without a reading", async () => {
    const { engine } = await startedEngine("on-the-go");
    const { i18n } = languages();
    const page = await mount(
      <StatsPage
        engine={engine}
        i18n={i18n}
        pluginId="stats"
        name="QuickLayer"
        goBack={() => {}}
      />,
    );
    await click(tab(page.container, "Range"));
    await click(byText(page.container, "Last 30 days"));
    expect(byText(page.container, "18% used in 50 min on battery")).toBeDefined();
    await click(tab(page.container, "Day"));
    expect(byText(page.container, "Battery")).toBeUndefined();
    await page.unmount();
    await engine.dispose();
  });

  it("shows what one game used on battery in its detail", async () => {
    const { engine } = await startedEngine("on-the-go");
    const { i18n } = languages();
    const page = await mount(
      <StatsPage
        engine={engine}
        i18n={i18n}
        pluginId="stats"
        name="QuickLayer"
        goBack={() => {}}
      />,
    );
    await click(tab(page.container, "Range"));
    await click(byText(page.container, "Last 30 days"));
    await click(gameLine(page.container, "Pixel Garden"));
    const battery = rowLabeled(page.container, "Battery");
    expect(battery?.querySelector(".sh-row__control")?.textContent).toBe(
      "18% used in 50 min on battery",
    );
    await page.unmount();
    await engine.dispose();
  });
});

describe("the page under the controller", () => {
  it("stops on every line of a page with no history yet, down to the as-of one", async () => {
    const { engine } = await startedEngine("first-run");
    const { i18n } = languages();
    const page = await mount(
      <StatsPage
        engine={engine}
        i18n={i18n}
        pluginId="stats"
        name="QuickLayer"
        goBack={() => {}}
      />,
    );
    const body = page.container.querySelector(".sh-page__body") as HTMLElement;
    const stops = [...body.querySelectorAll("[tabindex='0']")].map((el) => el.textContent);
    expect(stops).toEqual([
      "Now playingNothing running",
      "Play timeNo data",
      "SessionsNo data",
      "Days playedNo data",
      "GamesNo data",
      "Nothing recorded yet",
      expect.stringMatching(/^As of /),
    ]);
    await page.unmount();
    await engine.dispose();
  });
});

describe("accounts on the page", () => {
  const ACCOUNT_A = "a".repeat(32);
  const ACCOUNT_B = "b".repeat(32);
  const ACCOUNT_C = "c".repeat(32);

  /** Alpha by A, then Delta by C, then Beta by B, signed in now; `names` as the platform tells
   *  them while each is signed in. */
  async function accounts(names: Record<string, string> = {}, kv = memoryKeyValue()) {
    let id: string | null = ACCOUNT_A;
    const listeners = new Set<(next: string | null) => void>();
    const account: AccountSource = {
      current: () => id,
      name: () => (id ? (names[id] ?? null) : null),
      onChange(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    };
    const time = manualTime(T0 - 2 * DAY);
    const src = manualSource();
    const engine = createEngine({
      kv,
      storage: "persistent",
      source: src.source,
      clock: time.clock,
      scheduler: time.scheduler,
      account,
    });
    await act(() => engine.start());
    time.advance(2 * DAY);
    const at = (minutes: number) => T0 - minutes * MINUTE;
    const signIn = (next: string) => {
      id = next;
      for (const listener of [...listeners]) listener(next);
    };
    signIn(ACCOUNT_A);
    src.emit({ kind: "account", id: ACCOUNT_A }, at(180));
    src.emit({ kind: "app.start", appId: 1, name: "Alpha" }, at(180));
    src.emit({ kind: "idle", state: "active" }, at(180));
    src.emit({ kind: "app.stop", appId: 1 }, at(150));
    signIn(ACCOUNT_C);
    src.emit({ kind: "account", id: ACCOUNT_C }, at(120));
    src.emit({ kind: "app.start", appId: 4, name: "Delta" }, at(120));
    src.emit({ kind: "app.stop", appId: 4 }, at(90));
    signIn(ACCOUNT_B);
    src.emit({ kind: "account", id: ACCOUNT_B }, at(50));
    src.emit({ kind: "app.start", appId: 2, name: "Beta" }, at(50));
    src.emit({ kind: "app.stop", appId: 2 }, at(20));
    await settle();
    return { engine, kv, page: () => openPage(engine) };
  }

  async function openPage(engine: StatsEngine) {
    const { i18n } = languages();
    const page = await mount(
      <StatsPage
        engine={engine}
        i18n={i18n}
        pluginId="stats"
        name="QuickLayer"
        goBack={() => {}}
      />,
    );
    const c = page.container;
    const chip = () =>
      [...c.querySelectorAll<HTMLElement>(".sh-chip")].find((el) =>
        el.textContent?.startsWith("Accounts"),
      );
    const choose = async (label: string) => {
      await click(chip());
      await click(byText(c, label)?.closest("[role=option]"));
      await settle();
    };
    const options = async () => {
      await click(chip());
      const labels = [...c.querySelectorAll("[role=option]")].map((o) => o.textContent);
      await click(chip());
      return labels;
    };
    const names = () => games(c).map(([name]) => name);
    return { c, page, choose, options, chip, games: names };
  }

  it("offers the account signed in now first, the others in turn and every account last", async () => {
    const { engine, page } = await accounts();
    const { options, games, choose, page: view } = await page();
    expect(await options()).toEqual([
      "✓This account",
      "Another account 1",
      "Another account 2",
      "All accounts",
    ]);
    expect(games()).toEqual(["Beta"]);
    await choose("Another account 2");
    expect(games()).toEqual(["Delta"]);
    await choose("All accounts");
    expect(games()).toEqual(["Beta", "Delta", "Alpha"]);
    await choose("This account");
    expect(games()).toEqual(["Beta"]);
    await view.unmount();
    await engine.dispose();
  });

  it("names another account as it was named while signed in here", async () => {
    const { engine, kv, page } = await accounts({ [ACCOUNT_A]: "Ana" });
    const { options, page: view } = await page();
    expect(await options()).toEqual(["✓This account", "Ana", "Another account 1", "All accounts"]);
    expect(await kv.get("account-names")).toEqual({ [ACCOUNT_A]: "Ana" });
    await view.unmount();
    await engine.dispose();
  });

  it("keeps the last choice, on the next page and after a restart", async () => {
    const { engine, kv, page } = await accounts();
    const first = await page();
    await first.choose("Another account 1");
    expect(first.games()).toEqual(["Alpha"]);
    await first.page.unmount();
    const again = await openPage(engine);
    expect(again.games()).toEqual(["Alpha"]);
    await again.page.unmount();
    await engine.dispose();
    const restarted = createEngine({
      kv,
      storage: "persistent",
      source: null,
      clock: manualTime(T0).clock,
      scheduler: manualTime(T0).scheduler,
    });
    await act(() => restarted.start());
    expect(restarted.state.get().scope).toEqual({ account: ACCOUNT_A });
    await restarted.dispose();
  });

  it("offers the choice inside a game's sessions too, and B goes back to the list", async () => {
    const { engine, page } = await accounts();
    const { c, choose, chip, page: view } = await page();
    await choose("All accounts");
    await click(gameLine(c, "Alpha"));
    expect(c.querySelector(".sh-page__title")?.textContent).toBe("Alpha");
    expect(chip()).toBeDefined();
    const level = c.querySelector(".sh-page")?.parentElement as HTMLElement;
    await act(async () => {
      level.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(c.querySelector(".sh-page__title")?.textContent).toBe("QuickLayer");
    await view.unmount();
    await engine.dispose();
  });

  it("offers no choice while the history has one account, and shows all play", async () => {
    let id: string | null = null;
    const account: AccountSource = {
      current: () => id,
      name: () => null,
      onChange: () => () => {},
    };
    const time = manualTime(T0 - DAY);
    const src = manualSource();
    const kv = memoryKeyValue();
    const engine = createEngine({
      kv,
      storage: "persistent",
      source: src.source,
      clock: time.clock,
      scheduler: time.scheduler,
      account,
    });
    await act(() => engine.start());
    time.advance(DAY);
    const at = (minutes: number) => T0 - minutes * MINUTE;
    src.emit({ kind: "app.start", appId: 2, name: "Beta" }, at(180));
    src.emit({ kind: "idle", state: "active" }, at(180));
    src.emit({ kind: "app.stop", appId: 2 }, at(150));
    id = ACCOUNT_A;
    src.emit({ kind: "account", id: ACCOUNT_A }, at(120));
    src.emit({ kind: "app.start", appId: 1, name: "Alpha" }, at(120));
    src.emit({ kind: "app.stop", appId: 1 }, at(90));
    await settle();
    expect(engine.accounts()).toEqual([ACCOUNT_A]);
    const { page, chip, games } = await openPage(engine);
    expect(chip()).toBeUndefined();
    expect(games().sort()).toEqual(["Alpha", "Beta"]);
    await page.unmount();
    await engine.dispose();
  });

  it("offers no choice while no account is known", async () => {
    const { c, view, engine } = await boot();
    expect(c.querySelector(".sh-chips")).toBeNull();
    expect(games(c)).toHaveLength(3);
    await view.unmount();
    await engine.dispose();
  });
});
