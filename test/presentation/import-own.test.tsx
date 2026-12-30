import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MINUTE } from "../../src/index";
import {
  ACCOUNT,
  type Before,
  counts,
  engineOf,
  focused,
  held,
  importing,
  NOW,
  type Page,
  played,
  pressIn,
  result,
  rows,
  said,
  shown,
  step,
  store,
} from "./import-kit";
import { until } from "./session-dialogs";

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const [A, B, C] = [
  played(1, "2026-12-10T20:00", 60),
  played(2, "2026-12-11T20:00", 30),
  played(3, "2026-12-12T20:00", 45),
];

type Engine = Awaited<ReturnType<typeof engineOf>>;

/** QuickLayer's file of an engine with the history given, after what is done to it. */
async function fileOf(
  before: Before,
  change: (engine: Engine) => Promise<unknown> = async () => {},
) {
  const engine = await engineOf(before);
  await act(async () => void (await change(engine)));
  const text = engine.exportFile()?.text ?? "";
  await engine.dispose();
  return text;
}

async function open(text: string, before: Before = {}) {
  const page = await importing({ own: { "history.json": text } }, before);
  await pressIn(page, "QuickLayer", "History file");
  await until(() => shown(page, ".sh-modal"));
  await until(() => expect(page.c.textContent).toContain("history.json"));
  await page.press(
    "[role=option], .sh-modal .sh-row [tabindex], .sh-modal .sh-row",
    "history.json",
  );
  return page;
}

const refused = async () => ({ ok: false, reason: "gone", message: "No such file" }) as const;

const gone = () =>
  fileOf({ sessions: [A, B, C] }, (engine) =>
    engine.removeForGood([A.id], { withoutRestorePoint: true }),
  );

const games = (page: Page) => held(page).map(({ appId }) => appId);

describe("the preview of QuickLayer's own file", () => {
  it("counts what goes in and what is here, and stores it at the button alone", async () => {
    const page = await open(await fileOf({ sessions: [A, B, C] }), { sessions: [A] });
    await step(page, "Check");
    expect(counts(page)).toEqual(["2", "1", "0", "0"]);
    expect(games(page)).toEqual([1]);
    await store(page);
    expect(games(page)).toEqual([1, 2, 3]);
    expect(result(page)).toEqual({
      title: "Import done",
      body: "Sessions imported: 2 · daily totals: 0",
    });
    await page.press(".sh-banner .sh-btn", "Undo the import");
    await until(() => expect(result(page).title).toBe("Import undone"));
    expect(games(page)).toEqual([1]);
    await page.unmount();
  });

  it("tells the changes, the states and the earlier time that come with it", async () => {
    const earlier = {
      appId: 1,
      account: ACCOUNT,
      origin: "source-1",
      activeMs: 60 * MINUTE,
      at: 5,
    };
    const text = await fileOf(
      { sessions: [A, B], more: { earlier: [earlier] } },
      async (engine) => {
        await engine.setGameState(1, "finished");
        await engine.revise({ kind: "times", session: B.id, activeMs: 20 * MINUTE });
      },
    );
    const page = await open(text, { sessions: [A, B] });
    await step(page, "Check");
    expect(rows(page, "Good to know").map(({ label }) => label)).toEqual([
      "1 change to sessions comes with it",
      "1 game state comes with it",
      "1 total of earlier time comes with it",
    ]);
    await store(page, "Import");
    expect(result(page).body).toBe("1 change to sessions · 1 total of earlier time · 1 game state");
    await page.press(".sh-row", "Import another file");
    await pressIn(page, "QuickLayer", "History file");
    await until(() => expect(page.c.textContent).toContain("history.json"));
    await page.press(
      "[role=option], .sh-modal .sh-row [tabindex], .sh-modal .sh-row",
      "history.json",
    );
    await step(page, "Check");
    expect(page.texts(".sh-banner__title")).toEqual(["Everything in this file is already here"]);
    await page.unmount();
  });

  it("says why a file is not one", async () => {
    const page = await open("{}");
    expect(await said(page)).toEqual({
      title: "The file was not imported",
      body: "Not a QuickLayer history file",
    });
    await page.unmount();
  });

  it("says what the edition says of a file it cannot open", async () => {
    const page = await importing({}, {}, { files: { saveText: refused, openText: refused } });
    await pressIn(page, "QuickLayer", "History file");
    expect((await said(page)).body).toBe("No such file");
    await page.unmount();
  });
});

describe("a file that deletes sessions kept here", () => {
  it("says so first and asks before it does", async () => {
    const page = await open(await gone(), { sessions: [A, B] });
    await step(page, "Check");
    expect(page.texts(".sh-banner__title")).toEqual(["This file deletes 1 session kept here"]);
    await page.press(".sh-btn", "Add 1 session");
    expect(page.texts(".sh-confirm__title")).toEqual(["Delete 1 session kept here?"]);
    expect(focused()).toBe("Cancel");
    await page.press(".sh-confirm .sh-btn", "Cancel");
    expect(games(page)).toEqual([1, 2]);
    await page.press(".sh-btn", "Add 1 session");
    await page.press(".sh-confirm .sh-btn", "Import and delete");
    await step(page, "Done");
    expect(games(page)).toEqual([2, 3]);
    expect(result(page).body).toContain("1 session deleted here, as the file asks");
    await page.unmount();
  });
});

describe("a file of QuickLayer's own that is not stored", () => {
  it("asks before going on without a restore point", async () => {
    const page = await open(await fileOf({ sessions: [A] }));
    await step(page, "Check");
    const store = vi.spyOn(page.engine, "importText").mockResolvedValueOnce("no-restore-point");
    await page.press(".sh-btn", "Add 1 session");
    await until(() => expect(page.texts(".sh-confirm__title")).toHaveLength(1));
    await page.press(".sh-confirm .sh-btn", "Import anyway");
    await step(page, "Done");
    expect(store.mock.calls.map(([, options]) => options)).toEqual([
      { withoutRestorePoint: false },
      { withoutRestorePoint: true },
    ]);
    await page.unmount();
  });

  it("says why over the preview", async () => {
    const page = await open(await fileOf({ sessions: [A] }));
    await step(page, "Check");
    vi.spyOn(page.engine, "importText").mockRejectedValueOnce(new Error("full"));
    await page.press(".sh-btn", "Add 1 session");
    expect((await said(page)).title).toBe("Nothing was added");
    expect(games(page)).toEqual([]);
    await page.unmount();
  });
});
