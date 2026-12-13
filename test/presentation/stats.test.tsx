import { act } from "react";
import { describe, expect, it } from "vitest";
import {
  type AccountSource,
  type CaptureSink,
  type CaptureSource,
  createEngine,
  memoryKeyValue,
} from "../../src/index";
import { type ClientPlaytime, type GameNames, StatsPage } from "../../src/presentation/index";
import { DAY, MINUTE } from "../../src/shared/time";
import { flush, manualTime, T0 } from "../helpers";
import { languages, startedEngine } from "./kit";
import { byText, click, mount } from "./render";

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
async function boot(clientPlaytime?: ClientPlaytime, names?: GameNames) {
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
    expect(tabs).toEqual(["Today", "This week", "Last 30 days", "Range"]);
    expect(byText(c, "25 min so far")).toBeDefined();
    await click(backButton(c));
    expect(back).toEqual(["back"]);
    await view.unmount();
    await engine.dispose();
  });

  it("totals the day, counting simultaneous games once", async () => {
    const { c, view, engine } = await boot();
    expect(rows(c, "Today")).toEqual([
      ["Play time", "", "2 h"],
      ["Sessions", "", "3"],
      ["Games", "", "3"],
    ]);
    // Counts take the font of the play time beside them.
    expect(section(c, "Today")?.querySelectorAll(".sh-mono")).toHaveLength(0);
    expect(section(c, "Today")?.querySelector(".sh-section__note")?.textContent).toBe(
      "Some time is estimated · Two games at once count once",
    );
    expect(rows(c, "By game")).toEqual([
      ["Beta", "1 session", "1 h"],
      ["Alpha", "1 session", "1 h"],
      ["Gamma", "1 session", "25 min"],
    ]);
    await click(tab(c, "This week"));
    expect(rows(c, "This week")[0]).toEqual(["Play time", "", "2 h"]);
    await view.unmount();
    await engine.dispose();
  });

  it("names a game by the client when its sessions have no name, by its id when nothing does", async () => {
    const names = (appId: number) => ({ 1: "Alpha", 3: "Gamma" })[appId];
    const { c, view, engine } = await boot(undefined, names);
    expect(rows(c, "By game").map(([label]) => label)).toEqual(["App 2", "Alpha", "Gamma"]);
    expect(rowLabeled(c, "Now playing")?.textContent).toContain("Gamma");
    await click(rowLabeled(c, "Alpha"));
    expect(c.querySelector(".sh-page__title")?.textContent).toBe("Alpha");
    await view.unmount();
    await engine.dispose();
  });

  it("opens a game's sessions and corrects one", async () => {
    const { c, view, engine } = await boot();
    await click(rowLabeled(c, "Alpha"));
    expect(c.querySelector(".sh-page__title")?.textContent).toBe("Alpha");
    expect(rows(c, "Sessions")).toEqual([
      [
        "Thu, Oct 15, 10:00 AM",
        "Observed · This device · No account · No battery reading",
        "1 h 00 min",
      ],
    ]);
    await click(rowLabeled(c, "Thu, Oct 15, 10:00 AM"));
    expect(byText(c, "Correct duration")).toBeDefined();
    await click(byText(c, "Save")?.closest("button"));
    await settle();
    expect(rows(c, "Sessions")[0]?.[1]).toBe(
      "Corrected (observed 1 h 00 min) · This device · No account · No battery reading",
    );
    await click(backButton(c));
    expect(c.querySelector(".sh-page__title")?.textContent).toBe("QuickLayer");
    await view.unmount();
    await engine.dispose();
  });

  it("shows the client's own total apart, never in the totals", async () => {
    const { c, view, engine } = await boot(async (appId) => (appId === 1 ? 7200 : undefined));
    await click(rowLabeled(c, "Alpha"));
    await settle();
    expect(byText(c, "In your library: 120 h on every device")).toBeDefined();
    expect(rowLabeled(c, "Play time")?.querySelector(".sh-row__control")?.textContent).toBe("1 h");
    await click(backButton(c));
    await click(rowLabeled(c, "Beta"));
    await settle();
    expect(c.textContent).not.toContain("In your library");
    await view.unmount();
    await engine.dispose();
  });

  it("draws its texts in the active language and follows a change", async () => {
    const { c, view, engine, change } = await boot();
    await change("pt-BR");
    expect(tab(c, "Hoje")).toBeDefined();
    expect(rows(c, "Hoje")[0]?.[0]).toBe("Tempo de jogo");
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
    await click(tab(page.container, "Last 30 days"));
    expect(byText(page.container, "18% used in 50 min on battery")).toBeDefined();
    await click(tab(page.container, "Today"));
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
    await click(tab(page.container, "Last 30 days"));
    await click(rowLabeled(page.container, "Pixel Garden"));
    const battery = rowLabeled(page.container, "Battery");
    expect(battery?.querySelector(".sh-row__control")?.textContent).toBe(
      "18% used in 50 min on battery",
    );
    await page.unmount();
    await engine.dispose();
  });
});

describe("the page under the controller", () => {
  it("stops on every row of a period, its empty list and the as-of line", async () => {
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
      "Play time0 min",
      "Sessions0",
      "Games0",
      "No play in this period",
      expect.stringMatching(/^As of /),
    ]);
    await page.unmount();
    await engine.dispose();
  });
});

describe("accounts on the page", () => {
  const ACCOUNT_A = "a".repeat(32);
  const ACCOUNT_B = "b".repeat(32);

  it("counts the account signed in now, or every account on the device", async () => {
    let id: string | null = ACCOUNT_A;
    let told = (_next: string | null) => {};
    const account: AccountSource = {
      current: () => id,
      onChange(listener) {
        told = listener;
        return () => {};
      },
    };
    const time = manualTime(T0 - 2 * DAY);
    const src = manualSource();
    const engine = createEngine({
      kv: memoryKeyValue(),
      storage: "persistent",
      source: src.source,
      clock: time.clock,
      scheduler: time.scheduler,
      account,
    });
    await act(() => engine.start());
    time.advance(2 * DAY);
    const at = (minutes: number) => T0 - minutes * MINUTE;
    src.emit({ kind: "account", id: ACCOUNT_A }, at(120));
    src.emit({ kind: "app.start", appId: 1, name: "Alpha" }, at(120));
    src.emit({ kind: "idle", state: "active" }, at(120));
    src.emit({ kind: "app.stop", appId: 1 }, at(60));
    src.emit({ kind: "account", id: ACCOUNT_B }, at(50));
    src.emit({ kind: "app.start", appId: 2, name: "Beta" }, at(50));
    src.emit({ kind: "app.stop", appId: 2 }, at(20));
    id = ACCOUNT_B;
    told(ACCOUNT_B);
    await settle();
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
    const games = () => rows(c, "By game").map(([name]) => name);
    expect(games()).toEqual(["Beta"]);
    await click(byText(c, "Every account on this device"));
    expect(games()).toEqual(["Alpha", "Beta"]);
    await click(byText(c, "This account"));
    expect(games()).toEqual(["Beta"]);
    await page.unmount();
    await engine.dispose();
  });

  it("offers no choice while no account is known", async () => {
    const { c, view, engine } = await boot();
    expect(byText(c, "This account")).toBeUndefined();
    expect(rows(c, "By game")).toHaveLength(3);
    await view.unmount();
    await engine.dispose();
  });
});
