import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HISTORY_IMPORTERS, type PlayFileReason } from "../../src/index";
import { VIEW_CATALOGS } from "../../src/presentation/index";
import {
  type Device,
  back,
  exported,
  FIRST,
  focused,
  importing,
  NOW,
  NUMBER,
  type Page,
  pick,
  pressIn,
  rows,
  said,
  SECOND,
  shown,
  step,
  tables,
} from "./import-kit";
import { until } from "./session-dialogs";

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const PLAY = [{ game: 1, began: "2026-12-20T20:00:00", minutes: 60 }];
const kept = (account = NUMBER) => ({ account, size: 2_400_000, modified: NOW });
const titles = (page: Page) => page.texts(".sh-section__title");
const labels = (page: Page, title: string) => rows(page, title).map(({ label }) => label);

describe("what there is to import from", () => {
  it("is QuickLayer's own file, and each program's by a file or by what it keeps here", async () => {
    const device: Device = {
      accounts: { [NUMBER]: "a".repeat(32), "7": "c".repeat(32) },
      kept: {
        "source-2": [
          { ...kept(), text: tables(PLAY) },
          { ...kept("7"), size: 9_000, text: tables(PLAY) },
        ],
      },
    };
    const page = await importing(device);
    await until(() => expect(labels(page, SECOND)).toHaveLength(3));
    expect(titles(page)).toEqual(["QuickLayer", FIRST, SECOND]);
    expect(labels(page, FIRST)).toEqual(["Choose a file"]);
    expect(rows(page, SECOND)).toEqual([
      { label: "Found on this device", detail: "This account · 2.4 MB · Dec 23, 2026, 9:40 PM" },
      {
        label: "Found on this device",
        detail: "Another account 1 · 9 kB · Dec 23, 2026, 9:40 PM",
      },
      { label: "Choose a file", detail: ".db" },
    ]);
    expect(focused()).toContain("History file");
    await page.unmount();
  });

  it("leaves the programs out without the edition's reader, and says so with no files either", async () => {
    const own = await importing({}, {}, { playFiles: undefined });
    expect(titles(own)).toEqual(["QuickLayer"]);
    await own.unmount();
    const none = await importing({}, {}, { playFiles: undefined, files: undefined });
    expect(titles(none)).toEqual([]);
    expect(none.texts(".sh-empty__title")).toEqual(["There is nothing to import from here"]);
    await none.unmount();
  });

  it("offers only the programs' exports where the host picks the file", async () => {
    const openText = vi.fn(async () => ({ ok: true, text: exported(PLAY) }) as const);
    const files = { openText, saveText: openText as never };
    const page = await importing({}, {}, { files });
    expect(titles(page)).toEqual(["QuickLayer", FIRST]);
    await pressIn(page, FIRST, "Choose a file");
    expect(openText).toHaveBeenCalledWith({ accept: [".json"] });
    await step(page, "Check");
    await page.unmount();
  });

  it("offers what the device keeps with no files to pick", async () => {
    const page = await importing(
      { kept: { "source-1": [{ ...kept(), text: exported(PLAY) }] } },
      {},
      { files: undefined },
    );
    await until(() => expect(titles(page)).toEqual([FIRST]));
    expect(labels(page, FIRST)).toEqual(["Found on this device"]);
    await page.unmount();
  });

  it("names an account the edition does not take as another one", async () => {
    const page = await importing({ kept: { "source-2": [{ ...kept("9"), text: "" }] } });
    await until(() => expect(labels(page, SECOND)).toHaveLength(2));
    expect(rows(page, SECOND)[0]?.detail).toMatch(/^Another account · /);
    await page.unmount();
  });

  it("stays as it is when the edition cannot look for what is kept", async () => {
    const page = await importing();
    await page.unmount();
    const playFiles = { ...page.playFiles, find: async () => Promise.reject(new Error("no")) };
    const again = await importing({}, {}, { playFiles });
    expect(labels(again, SECOND)).toEqual(["Choose a file"]);
    await again.unmount();
  });
});

describe("reading a file", () => {
  const slow = () => {
    let go = () => {};
    const until = () => new Promise<void>((done) => (go = done));
    return { device: { programs: { "a.json": exported(PLAY) }, until }, go: () => go() };
  };

  it("shows that it reads, and one press stops it and goes back", async () => {
    const { device } = slow();
    const page = await importing(device);
    const stop = vi.spyOn(page.playFiles, "stop");
    await pick(page, FIRST, "a.json");
    await until(() => shown(page, "[role=progressbar]"));
    expect(focused()).toBe("Stop");
    await page.press(".sh-btn", "Stop");
    expect(stop).toHaveBeenCalled();
    expect(titles(page)).toContain(FIRST);
    expect(focused()).toContain("Choose a file");
    await page.unmount();
  });

  it("goes back with B, and what comes late is dropped", async () => {
    const { device, go } = slow();
    const page = await importing(device);
    await pick(page, FIRST, "a.json");
    await until(() => shown(page, "[role=progressbar]"));
    await back();
    await act(async () => go());
    expect(titles(page)).toContain(FIRST);
    expect(page.all(".ql-import-said")).toEqual([]);
    expect(page.goBack).not.toHaveBeenCalled();
    await page.unmount();
  });

  it("ends with the page", async () => {
    const page = await importing();
    const stop = vi.spyOn(page.playFiles, "stop");
    await page.unmount();
    expect(stop).toHaveBeenCalled();
  });

  it("goes back to the row it was opened from when the picker closes", async () => {
    const page = await importing({ programs: { "a.json": exported(PLAY) } });
    await pressIn(page, FIRST, "Choose a file");
    await until(() => shown(page, ".sh-modal"));
    await page.press(".sh-modal button", "Cancel");
    await until(() => expect(titles(page)).toContain(FIRST));
    expect(focused()).toContain("Choose a file");
    await page.unmount();
  });

  it("goes back to that row too when a refusal was on show as it was opened", async () => {
    const page = await importing({
      programs: { "a.json": exported(PLAY), "b.zip": { refused: "damaged" } },
    });
    await pick(page, FIRST, "b.zip");
    await said(page);
    await pick(page, FIRST, "a.json");
    await step(page, "Check");
    await back();
    expect(focused()).toMatch(/^Choose a file\.json/);
    await page.unmount();
  });

  it("never hands over a file whose name is refused whatever it holds", async () => {
    const name = HISTORY_IMPORTERS[0].neverOpens.find((each) => each.endsWith(".json")) ?? "";
    const page = await importing({ programs: { [name]: exported(PLAY) } });
    const read = vi.spyOn(page.playFiles, "readChosen");
    await pick(page, FIRST, name);
    expect((await said(page)).body).toMatch(/^QuickLayer may not open it/);
    expect(read).not.toHaveBeenCalled();
    await page.unmount();
  });
});

const bodies: Partial<Record<PlayFileReason, RegExp>> = {
  "too-large": /too large/,
  "not-this-source": new RegExp(`not a file of ${FIRST}.*at the top, not inside a folder`),
  "unknown-version": new RegExp(`a version of ${FIRST}`),
  damaged: /cut short or damaged/,
  "too-many": /up to 50,000/,
  unsettled: new RegExp(`Open ${FIRST} once, close it and try again`),
  "in-use": /Close the game and try again/,
  missing: /no longer there/,
  unreadable: /may not open it/,
  unsafe: /cut short or damaged/,
  "no-room": /Free some space/,
  unsupported: /can't read this kind of file/,
  "timed-out": /Try again/,
  busy: /Try again/,
  failed: /Try again/,
  "bad-request": /Try again/,
};

describe("a file that is not read", () => {
  it.each(Object.entries(bodies))("says why in a sentence: %s", async (reason, body) => {
    const refused = reason as PlayFileReason;
    const page = await importing({ programs: { "a.zip": { refused } } });
    await pick(page, FIRST, "a.zip");
    const told = await said(page);
    expect(told.title).toBe("The file was not imported");
    expect(told.body).toMatch(body);
    expect(told.body).not.toMatch(/[a-z]-[a-z]+-|not-this|timed-out|bad-request|in-use/);
    expect(focused()).toContain("The file was not imported");
    await page.unmount();
  });

  it("speaks of no archive for a program that packs none", async () => {
    const page = await importing({ programs: { "a.db": { refused: "not-this-source" } } });
    await pick(page, SECOND, "a.db");
    expect((await said(page)).body).toBe(`It is not a file of ${SECOND}.`);
    await page.unmount();
  });

  it("says which program it is of, chosen under another or as QuickLayer's own", async () => {
    const page = await importing({ programs: { "a.json": tables(PLAY) }, own: { "b.json": "" } });
    await pick(page, FIRST, "a.json");
    expect((await said(page)).body).toBe(`It is a file of ${SECOND}. Choose it under ${SECOND}.`);
    await page.unmount();
    const own = await importing({ own: { "b.json": exported(PLAY) } });
    await pressIn(own, "QuickLayer", "History file");
    await until(() => shown(own, ".sh-modal"));
    await until(() => expect(own.c.textContent).toContain("b.json"));
    await own.press("[role=option], .sh-modal .sh-row [tabindex], .sh-modal .sh-row", "b.json");
    expect((await said(own)).body).toBe(`It is a file of ${FIRST}. Choose it under ${FIRST}.`);
    await own.unmount();
  });

  it("takes the databases away once the device says it reads none", async () => {
    const page = await importing({
      kept: { "source-1": [{ ...kept(), text: { refused: "unsupported" } }] },
    });
    await until(() => expect(labels(page, FIRST)).toHaveLength(2));
    await pressIn(page, FIRST, "Found on this device");
    await said(page);
    expect(titles(page)).toEqual(["QuickLayer", FIRST]);
    expect(rows(page, FIRST)).toEqual([
      { label: "Choose a file", detail: expect.stringMatching(/^\.json · its exports start with/) },
    ]);
    await page.unmount();
  });

  it("says so when the edition fails, against its word", async () => {
    const page = await importing({ programs: { "a.json": exported(PLAY) } });
    vi.spyOn(page.playFiles, "readChosen").mockRejectedValue(new Error("gone"));
    await pick(page, FIRST, "a.json");
    expect((await said(page)).body).toBe("It could not be read now. Try again.");
    await page.unmount();
  });
});

describe("the texts of an import", () => {
  it("name no program of their own", () => {
    const names = HISTORY_IMPORTERS.map(({ name }) => name);
    const texts = VIEW_CATALOGS.map(({ messages }) => JSON.stringify(messages));
    expect(names.filter((name) => texts.some((text) => text.includes(name)))).toEqual([]);
  });
});
