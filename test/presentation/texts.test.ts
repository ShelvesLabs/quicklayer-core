import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_BUILDER_OPTIONS, REASONS_EN_US } from "../../src/index";
import { MINUTE } from "../../src/shared/time";
import {
  CATALOGS,
  capacity,
  createDisplay,
  DEFAULT_DISPLAY,
  DEFAULT_SETTINGS,
  displayOptions,
  isDense,
  SETTINGS_DECLARATION,
  VIEW_CATALOGS,
  VIEWS_EN_US,
} from "../../src/presentation/index";
import { catalogProblems, texts } from "../catalogs";

/** The texts recorded from the code the package came from, without the lines only an edition has. */
const recorded = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "fixtures", "equivalence", "texts.json"), "utf8"),
);

describe("the views' texts", () => {
  it("ship complete catalogs with no plugin or loader vocabulary", () => {
    expect(catalogProblems(VIEWS_EN_US, VIEW_CATALOGS)).toEqual([]);
    const words = VIEW_CATALOGS.flatMap((c) => Object.values(c.messages).flatMap(texts));
    expect(words.filter((text) => /\b(plugins?|loaders?)\b/i.test(text))).toEqual([]);
  });

  it("join the reasons and the views per language, English first", () => {
    expect(CATALOGS.map((c) => c.tag)).toEqual(["en-US", "pt-BR"]);
    const keys = Object.keys(CATALOGS[0]?.messages ?? {}).length;
    expect(keys).toBe(
      Object.keys(REASONS_EN_US.messages).length + Object.keys(VIEWS_EN_US.messages).length,
    );
  });

  it("say what the recorded texts said", () => {
    const [english, portuguese] = CATALOGS;
    expect(english?.messages).toEqual(recorded.en);
    expect(portuguese?.messages).toEqual(recorded.pt);
  });

  it("declare the settings as recorded, each in both languages", () => {
    expect(SETTINGS_DECLARATION).toEqual(recorded.settings);
    expect(DEFAULT_SETTINGS).toEqual({
      cardMode: "stack",
      showCards: true,
      gridSize: 4,
      gridText: "below",
      showIcons: true,
      cardPicture: "icon",
      listPicture: "icon",
      gridPicture: "cover",
      panelPicture: "icon",
      showCurrentSession: true,
      appearance: "native",
      hiddenGames: "",
      idleLeftOut: "",
      showNotices: false,
      noticeDuration: false,
      noticeDurationMinutes: 60,
      noticeBattery: false,
      noticeBatteryLevel: 20,
      noticeSummary: false,
      noticeSaveFailed: false,
      retentionDays: 30,
      minSessionMinutes: 5,
      mergeGapMinutes: 2,
    });
  });
});

describe("the history settings", () => {
  it("join a game opened again within 1 to 10 minutes, the builder's 2 by default", () => {
    const fields = SETTINGS_DECLARATION.sections.flatMap((section) => section.fields);
    const gap = fields.find((field) => field.id === "mergeGapMinutes");
    expect(gap).toMatchObject({
      type: "number",
      default: DEFAULT_BUILDER_OPTIONS.mergeGapMs / MINUTE,
      min: 1,
      max: 10,
      step: 1,
    });
    const ids = fields.map((field) => field.id);
    expect(ids.indexOf("mergeGapMinutes")).toBe(ids.indexOf("minSessionMinutes") + 1);
  });
});

describe("display options", () => {
  it("reads the display options from the declared settings defensively", () => {
    expect(displayOptions({})).toEqual(DEFAULT_DISPLAY);
    expect(
      displayOptions({
        showCards: false,
        cardMode: "list",
        gridSize: "6",
        gridText: "beside",
        showIcons: false,
        cardPicture: "kind",
        listPicture: "cover",
        gridPicture: "banner",
        panelPicture: "cover",
      }),
    ).toEqual({
      showCards: false,
      mode: "list",
      gridSize: 6,
      gridText: "beside",
      icons: false,
      picture: "kind",
      listPicture: "cover",
      gridPicture: "banner",
      panelPicture: "cover",
      appearance: "native",
    });
    expect(
      displayOptions({
        showCards: "no",
        cardMode: "tiles",
        gridSize: 5,
        gridText: "left",
        showIcons: "no",
        cardPicture: "hero",
        listPicture: "hero",
        gridPicture: 2,
        panelPicture: "banners",
        appearance: "plain",
      }),
    ).toEqual(DEFAULT_DISPLAY);
  });

  it("reads every arrangement the settings offer", () => {
    const layout = SETTINGS_DECLARATION.sections[0]?.fields.find((f) => f.id === "cardMode");
    const offered = layout?.options?.map((option) => option.value);
    expect(offered).toEqual(["stack", "list", "grid", "panel"]);
    expect(offered?.map((cardMode) => displayOptions({ cardMode }).mode)).toEqual(offered);
  });

  it("names the arrangements in one short word, and the look without a description", () => {
    const fields = SETTINGS_DECLARATION.sections[0]?.fields ?? [];
    const options = fields.find((field) => field.id === "cardMode")?.options ?? [];
    const names = options.flatMap(({ label }) => Object.values(label));
    expect(names).toHaveLength(8);
    expect(names.filter((name) => !/^\p{L}{1,8}$/u.test(name))).toEqual([]);
    expect(fields.find((field) => field.id === "appearance")).not.toHaveProperty("description");
  });

  it("takes the chosen look unless the edition imposes one", () => {
    expect(displayOptions({ appearance: "clean" }).appearance).toBe("clean");
    expect(displayOptions({ appearance: "clean" }, "native").appearance).toBe("native");
    expect(displayOptions({}, "clean").appearance).toBe("clean");
  });

  it("gives each mode its capacity and density", () => {
    const grid = { ...DEFAULT_DISPLAY, mode: "grid" as const, gridSize: 3 as const };
    expect([capacity(DEFAULT_DISPLAY), capacity(grid)]).toEqual([6, 3]);
    expect([isDense(DEFAULT_DISPLAY, 4), isDense(DEFAULT_DISPLAY, 3), isDense(grid, 6)]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("notifies only on a real change and stops after dispose", () => {
    const display = createDisplay({ declared: DEFAULT_DISPLAY });
    let notified = 0;
    display.state.subscribe(() => notified++);
    display.updateDeclared({ ...DEFAULT_DISPLAY });
    display.updateDeclared({ ...DEFAULT_DISPLAY, mode: "list" });
    display.dispose();
    display.updateDeclared({ ...DEFAULT_DISPLAY, mode: "grid" });
    expect([notified, display.state.get().options.mode]).toEqual([1, "list"]);
  });
});
