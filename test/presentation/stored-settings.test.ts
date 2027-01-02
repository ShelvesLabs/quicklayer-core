import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { type KeyValue, memoryKeyValue } from "../../src/index";
import {
  ALL_DEFAULT_SETTINGS,
  DEFAULT_SETTINGS,
  SAVES_SECTION,
  SETTINGS_KEY,
  settingRefusal,
  storedSettings,
} from "../../src/presentation/index";

type Values = Record<string, string | number | boolean>;

/** The settings as an edition on 0.2.3 saved them, some of each kind away from their default. */
const saved: Values = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "fixtures", "settings", "saved.json"), "utf8"),
);

const without = (values: Values, ...ids: string[]): Values =>
  Object.fromEntries(Object.entries(values).filter(([id]) => !ids.includes(id)));

const holding = (values: unknown) => memoryKeyValue({ [SETTINGS_KEY]: values });

async function loaded(kv = memoryKeyValue()) {
  const onError = vi.fn();
  const settings = storedSettings(kv, onError);
  await settings.load();
  return { kv, onError, port: settings.port };
}

describe("a setting's check", () => {
  it("takes a value of the field's type, among its options and within its range", () => {
    expect(settingRefusal("retentionDays", 90)).toBeUndefined();
    expect(settingRefusal("showCards", false)).toBeUndefined();
    expect(settingRefusal("hiddenGames", "7,12")).toBeUndefined();
    expect(settingRefusal("minSessionMinutes", 30)).toBeUndefined();
  });

  it("says why it refuses the others", () => {
    expect(settingRefusal("missing", 1)).toBe("unknown-key");
    expect(settingRefusal("showCards", "yes")).toBe("wrong-type");
    expect(settingRefusal("retentionDays", 45)).toBe("not-an-option");
    expect(settingRefusal("cardMode", "pile")).toBe("not-an-option");
    expect(settingRefusal("minSessionMinutes", 31)).toBe("out-of-range");
    expect(settingRefusal("minSessionMinutes", 0)).toBe("out-of-range");
    expect(settingRefusal("minSessionMinutes", 2.5)).toBe("out-of-range");
  });

  it("knows the native integrations and the additional features", () => {
    expect(settingRefusal("nativeNotices", true)).toBeUndefined();
    expect(settingRefusal("ownTab", true)).toBeUndefined();
    expect(settingRefusal("nativeConsent", 1)).toBe("wrong-type");
  });

  it("takes every default", () => {
    const refused = Object.entries(ALL_DEFAULT_SETTINGS).filter(([id, value]) =>
      settingRefusal(id, value),
    );
    expect(refused).toEqual([]);
  });
});

describe("the stored settings", () => {
  it("default the native integrations and the additional features after the shared ones", () => {
    expect(ALL_DEFAULT_SETTINGS).toEqual({
      ...DEFAULT_SETTINGS,
      nativeIntegrations: false,
      nativeNotices: false,
      nativePerformance: false,
      nativeQuickSettings: false,
      nativeConsent: "",
      checkUpdates: true,
      betaChannel: false,
      ownTab: false,
    });
    const shared = Object.keys(DEFAULT_SETTINGS);
    expect(Object.keys(ALL_DEFAULT_SETTINGS).slice(0, shared.length)).toEqual(shared);
  });

  it("start from the defaults and load what was saved that the fields take", async () => {
    const kv = memoryKeyValue({
      [SETTINGS_KEY]: { retentionDays: 90, minSessionMinutes: 99, stray: 1 },
    });
    const settings = storedSettings(kv, vi.fn());
    expect(settings.port.get()).toEqual(ALL_DEFAULT_SETTINGS);
    const heard = vi.fn();
    settings.port.subscribe(heard);
    await settings.load();
    expect(settings.port.get()).toEqual({ ...ALL_DEFAULT_SETTINGS, retentionDays: 90 });
    expect(heard).toHaveBeenCalledOnce();
  });

  it("keep the defaults when the read fails, and say so", async () => {
    const onError = vi.fn();
    const kv: KeyValue = { ...memoryKeyValue(), get: () => Promise.reject(new Error("gone")) };
    const settings = storedSettings(kv, onError);
    await settings.load();
    expect(settings.port.get()).toEqual(ALL_DEFAULT_SETTINGS);
    expect(onError).toHaveBeenCalledOnce();
  });

  it("keep the defaults while nothing was saved", async () => {
    const { port, onError } = await loaded();
    expect(port.get()).toEqual(ALL_DEFAULT_SETTINGS);
    expect(onError).not.toHaveBeenCalled();
  });

  it.each([null, "showCards", 7, [false]])("keep the defaults over a saved %j", async (odd) => {
    const { port, onError } = await loaded(holding(odd));
    expect(port.get()).toEqual(ALL_DEFAULT_SETTINGS);
    expect(onError).not.toHaveBeenCalled();
  });

  it("write a value the field takes and tell the listeners, and refuse the others", async () => {
    const kv = memoryKeyValue();
    const settings = storedSettings(kv, vi.fn());
    const heard = vi.fn();
    const off = settings.port.subscribe(heard);
    expect(settings.port.set("minSessionMinutes", 10)).toEqual({ status: "ok" });
    expect(settings.port.set("minSessionMinutes", 0)).toEqual({
      status: "refused",
      reason: "out-of-range",
    });
    off();
    settings.port.set("minSessionMinutes", 12);
    expect(heard).toHaveBeenCalledOnce();
    expect(await kv.get(SETTINGS_KEY)).toEqual({ ...ALL_DEFAULT_SETTINGS, minSessionMinutes: 12 });
  });

  it("keep a value whose save fails, and say so", async () => {
    const onError = vi.fn();
    const kv: KeyValue = { ...memoryKeyValue(), set: () => Promise.reject(new Error("full")) };
    const settings = storedSettings(kv, onError);
    expect(settings.port.set("showCards", false)).toEqual({ status: "ok" });
    await Promise.resolve();
    expect(settings.port.get().showCards).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe("the settings an edition on 0.2.3 saved", () => {
  // The panel's picture, the join of a game opened again and the games counted only with input
  // came later: they start from their defaults.
  const now = { ...saved, panelPicture: "icon", mergeGapMinutes: 2, idleLeftOut: "" };

  it("read as they were saved", async () => {
    const { port } = await loaded(holding(saved));
    expect(port.get()).toEqual(now);
  });

  it("are saved again with the same values", async () => {
    const { kv, port } = await loaded(holding(saved));
    port.set("gridSize", 2);
    expect(await kv.get(SETTINGS_KEY)).toEqual({ ...now, gridSize: 2 });
  });

  it("read a field that holds what it cannot take as its default", async () => {
    const { port } = await loaded(
      holding({ ...saved, cardMode: "pile", minSessionMinutes: 99, showIcons: "no" }),
    );
    expect(port.get()).toEqual({
      ...now,
      cardMode: "stack",
      minSessionMinutes: 5,
      showIcons: true,
    });
  });

  it("read a missing field as its default, and save it with the others", async () => {
    const { kv, port } = await loaded(holding(without(saved, "noticeBatteryLevel", "ownTab")));
    expect(port.get()).toEqual({ ...now, noticeBatteryLevel: 20, ownTab: false });
    port.set("ownTab", true);
    expect(await kv.get(SETTINGS_KEY)).toEqual(now);
  });
});

describe("the sections an edition keeps after the others", () => {
  const savesDefaults: Values = Object.fromEntries(
    SAVES_SECTION.fields.map((field) => [field.id, field.default as boolean | number]),
  );
  const kept: Values = { ...ALL_DEFAULT_SETTINGS, ...saved };
  const withSaves = async (kv: KeyValue) => {
    const settings = storedSettings(kv, vi.fn(), [SAVES_SECTION]);
    await settings.load();
    return settings.port;
  };

  it("take and refuse values as the others do", async () => {
    const port = await withSaves(memoryKeyValue());
    expect(port.get()).toEqual({ ...ALL_DEFAULT_SETTINGS, ...savesDefaults });
    expect(port.set("reentryAfter", 7)).toEqual({ status: "ok" });
    expect(port.set("reentryAfter", 5)).toEqual({ status: "refused", reason: "not-an-option" });
    expect(port.set("readSaves", 1)).toEqual({ status: "refused", reason: "wrong-type" });
    expect(port.get().reentryAfter).toBe(7);
  });

  it("are saved after what was there, and read back where their fields take it", async () => {
    const kv = holding(saved);
    (await withSaves(kv)).set("readSaves", true);
    expect(JSON.stringify(await kv.get(SETTINGS_KEY))).toBe(
      JSON.stringify({ ...kept, ...savesDefaults, readSaves: true }),
    );
    await kv.set(SETTINGS_KEY, { ...saved, readSaves: true, savesListDays: 3 });
    expect((await withSaves(kv)).get()).toEqual({ ...kept, ...savesDefaults, readSaves: true });
  });

  it("are unknown to a store without them", async () => {
    const { port } = await loaded(holding({ ...saved, readSaves: true }));
    expect(port.get()).toEqual(kept);
    expect(port.set("readSaves", true)).toEqual({ status: "refused", reason: "unknown-key" });
    expect(settingRefusal("readSaves", true)).toBe("unknown-key");
  });
});
