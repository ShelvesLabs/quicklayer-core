import { type HostUiPort, ShProvider } from "@shelveslabs/ui";
import { act, cloneElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { type KeyValue, memoryKeyValue } from "../../src/index";
import { type HistoryFiles, HistorySection, viewsInEnglish } from "../../src/presentation/index";
import { flush } from "../helpers";
import { folderDisk, rowNamed } from "./disk";
import { startedEngine } from "./kit";
import { byText, click, mount } from "./render";

const t = viewsInEnglish;
const settle = () => act(flush);
type Engine = Awaited<ReturnType<typeof startedEngine>>["engine"];
type View = Awaited<ReturnType<typeof mount>>;
type Dialog = ReactElement<{ closeModal?: () => void }>;

const button = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-btn")].find(
    (b) => b.textContent === text || b.getAttribute("aria-label") === text,
  );

type Answer = (dialog: HTMLElement) => Promise<void>;

async function answered(dialog: Dialog | undefined, answer: Answer) {
  if (!dialog) throw new Error("no dialog");
  const shown = await mount(cloneElement(dialog, { closeModal: () => undefined }));
  await settle();
  await answer(shown.container);
  await settle();
  await shown.unmount();
}

/** A host that draws the panel again after one of its dialogs, having taken it down while it was
 *  open, or that keeps it there. */
async function hostOf(engine: Engine, files: HistoryFiles, keeps = false) {
  const opened: Dialog[] = [];
  const ui: HostUiPort = { dialogs: { open: (dialog) => void opened.push(dialog as Dialog) } };
  const sections = { isOpen: () => true, keep: () => undefined, subscribe: () => () => undefined };
  const draw = () =>
    mount(
      <ShProvider pluginId="panel" surface="qam" ui={ui}>
        <HistorySection
          engine={engine}
          name="QuickLayer"
          sections={sections}
          files={files}
          locale="en-US"
          t={t}
        />
      </ShProvider>,
    );
  let panel: View = await draw();
  await settle();
  const press = async (label: string) => {
    await click(button(panel.container, label));
    await settle();
  };
  /** Presses what opens a dialog, and answers it with the panel gone where the host takes it. */
  const through = async (label: string, answer: Answer) => {
    await press(label);
    if (!keeps) await panel.unmount();
    await answered(opened.pop(), answer);
    if (!keeps) await reopen();
  };
  const reopen = async () => {
    panel = await draw();
    await settle();
  };
  /** How many times it offers to go on without a restore point. */
  const offers = () =>
    [...panel.container.querySelectorAll(".sh-btn")].filter((b) => b.textContent === GO_ON).length;
  const says = (text: string) => byText(panel.container, text) !== undefined;
  return {
    press,
    through,
    says,
    offers,
    reopen,
    panel: () => panel.container,
    text: () => panel.container.textContent,
    end: () => panel.unmount(),
  };
}

const GO_ON = "Continue without a restore point";

const pick = (name: string) => (dialog: HTMLElement) => click(rowNamed(dialog, name));
const accept = (label: string) => (dialog: HTMLElement) => click(button(dialog, label));

async function filesOf(engine: Engine) {
  const backup = await engine.backupFile();
  const disk = folderDisk({
    "mine.slvault": backup?.ok ? backup.text : "",
    "mine.json": engine.exportFile()?.text ?? "",
    "other.slvault": "{}",
    "other.json": "{}",
  });
  return disk.files;
}

const sessionsIn = (engine: Engine) => engine.historyView()?.view.sessions.length ?? 0;

/** A place for restore points whose writes all fail, as a full disk. */
const unwritable: KeyValue = {
  ...memoryKeyValue(),
  set: () => Promise.reject(new Error("disk full")),
};

describe("a panel taken down by its own dialogs", () => {
  it("asks before restoring the backup picked, and restores it", async () => {
    const { engine } = await startedEngine();
    const files = await filesOf(engine);
    const played = sessionsIn(engine);
    await engine.purge();
    const host = await hostOf(engine, files);
    await host.through("Restore a backup", pick("mine.slvault"));
    expect(host.text()).toMatch(/Backup of .+: \d+ sessions/);
    expect(sessionsIn(engine)).toBe(0);
    await host.press("Restore");
    expect(host.text()).toContain("Sessions imported:");
    expect(sessionsIn(engine)).toBe(played);
    await host.end();
    await engine.dispose();
  });

  it("tells what became of an import, a save and a file it cannot read", async () => {
    const { engine } = await startedEngine();
    const host = await hostOf(engine, await filesOf(engine));
    await host.through("Import history", pick("mine.json"));
    expect(host.says("Nothing new in this file")).toBe(true);
    await host.through("Import history", pick("other.json"));
    expect(host.says("Not a QuickLayer history file")).toBe(true);
    expect(host.says("Nothing new in this file")).toBe(false);
    await host.through("Export history", accept("Save"));
    expect(host.says("Saved as quicklayer-history-2026-10-15.json")).toBe(true);
    await host.through("Back up everything", accept("Save"));
    expect(host.says("Saved as quicklayer-2026-10-15.slvault")).toBe(true);
    await host.through("Restore a backup", pick("other.slvault"));
    expect(host.says("Not a QuickLayer backup")).toBe(true);
    await host.through("Restore a backup", accept("Cancel"));
    expect(host.says("Not a QuickLayer backup")).toBe(false);
    await host.end();
    await engine.dispose();
  });

  it("asks whether to go on without a restore point, then does", async () => {
    const { engine } = await startedEngine("week-of-play", undefined, {
      restorePoints: unwritable,
    });
    const host = await hostOf(engine, await filesOf(engine));
    await host.through("Import history", pick("mine.json"));
    await host.press(GO_ON);
    expect(host.says("Nothing new in this file")).toBe(true);
    await host.through("Delete history", accept("Delete"));
    expect(sessionsIn(engine)).toBeGreaterThan(0);
    await host.press(GO_ON);
    expect(sessionsIn(engine)).toBe(0);
    expect(host.says(GO_ON)).toBe(false);
    await host.end();
    await engine.dispose();
  });

  it("keeps each engine's question to itself, until it is cancelled", async () => {
    const [mine, theirs] = [(await startedEngine()).engine, (await startedEngine()).engine];
    const files = await filesOf(mine);
    const host = await hostOf(mine, files);
    await host.through("Restore a backup", pick("mine.slvault"));
    const other = await hostOf(theirs, files);
    expect(host.text()).toContain("Backup of");
    expect(other.text()).not.toContain("Backup of");
    await host.press("Cancel");
    expect(host.text()).not.toContain("Backup of");
    for (const each of [host, other]) await each.end();
    for (const engine of [mine, theirs]) await engine.dispose();
  });
});

describe("the offer to go on without a restore point", () => {
  const start = async (keeps: boolean) => {
    const { engine } = await startedEngine("week-of-play", undefined, {
      restorePoints: unwritable,
    });
    return { engine, host: await hostOf(engine, await filesOf(engine), keeps) };
  };

  it.each([
    ["taken down by its dialogs", false],
    ["left in place", true],
  ])("is one at a time, the last action's, in a panel %s", async (_where, keeps) => {
    const { engine, host } = await start(keeps);
    const played = sessionsIn(engine);
    await host.through("Delete history", accept("Delete"));
    expect(host.offers()).toBe(1);
    await host.through("Import history", pick("mine.json"));
    expect(host.offers()).toBe(1);
    await host.through("Restore a backup", pick("mine.slvault"));
    expect(host.offers()).toBe(0);
    await host.press("Restore");
    expect(host.offers()).toBe(1);
    await host.press(GO_ON);
    expect(host.offers()).toBe(0);
    expect(host.text()).toContain("Nothing new in this file");
    expect(sessionsIn(engine)).toBe(played);
    await host.end();
    await engine.dispose();
  });

  it.each([
    ["Delete history", accept("Delete"), accept("Cancel")],
    ["Import history", pick("mine.json"), accept("Cancel")],
    ["Import history", pick("mine.json"), pick("other.json")],
  ])("goes once %s is asked for again and left", async (label, first, second) => {
    const { engine, host } = await start(false);
    await host.through(label, first);
    expect(host.offers()).toBe(1);
    await host.through(label, second);
    expect(host.offers()).toBe(0);
    await host.end();
    await engine.dispose();
  });

  it.each([
    ["Export history", accept("Cancel")],
    ["Back up everything", accept("Cancel")],
  ])("goes when %s begins", async (label, answer) => {
    const { engine, host } = await start(false);
    await host.through("Delete history", accept("Delete"));
    await host.through(label, answer);
    expect(host.offers()).toBe(0);
    await host.end();
    await engine.dispose();
  });

  it("to delete ends with the panel, and comes back by the confirmation alone", async () => {
    const { engine, host } = await start(false);
    await host.through("Delete history", accept("Delete"));
    await host.end();
    await host.reopen();
    expect(host.offers()).toBe(0);
    await host.through("Delete history", accept("Delete"));
    expect(host.offers()).toBe(1);
    await host.end();
    await engine.dispose();
  });
});

describe("what a panel left behind", () => {
  it("is there for a minute, the choice over the settings too, and then is gone", async () => {
    const settings = { get: () => ({ retentionDays: 90 }), set: () => undefined };
    const { engine } = await startedEngine("week-of-play", undefined, { settings });
    const host = await hostOf(engine, await filesOf(engine));
    await host.through("Restore a backup", pick("mine.slvault"));
    const on = () => [...host.panel().querySelectorAll('[role="switch"]')].at(-1);
    await click(on());
    expect(on()?.getAttribute("aria-checked")).toBe("true");
    await host.end();
    await host.reopen();
    expect(host.text()).toContain("Backup of");
    expect(on()?.getAttribute("aria-checked")).toBe("true");
    vi.useFakeTimers();
    await host.end();
    vi.advanceTimersByTime(60_000);
    vi.useRealTimers();
    await host.reopen();
    expect(host.text()).not.toContain("Backup of");
    await host.end();
    await engine.dispose();
  });

  it("offers nothing after a minute, even before the user's eyes", async () => {
    const { engine } = await startedEngine("week-of-play", undefined, {
      restorePoints: unwritable,
    });
    const host = await hostOf(engine, await filesOf(engine));
    await host.through("Restore a backup", pick("mine.slvault"));
    const timers = vi.spyOn(globalThis, "setTimeout");
    await host.press("Restore");
    expect(host.offers()).toBe(1);
    const [expire] = timers.mock.calls.filter(([, ms]) => ms === 60_000).at(-1) ?? [];
    timers.mockRestore();
    await act(async () => expire?.());
    expect(host.offers()).toBe(0);
    await host.end();
    await engine.dispose();
  });

  it.each([
    ["Import history", pick("mine.json")],
    ["Delete history", accept("Delete")],
  ])("says so when the change of %s cannot be written", async (label, answer) => {
    const { engine, kv } = await startedEngine();
    const host = await hostOf(engine, await filesOf(engine));
    kv.set = () => Promise.reject(new Error("disk full"));
    kv.remove = () => Promise.reject(new Error("disk full"));
    const played = sessionsIn(engine);
    await host.through(label, answer);
    expect(host.text()).toContain("The change to the history could not be saved");
    expect(sessionsIn(engine)).toBe(played);
    await host.end();
    await engine.dispose().catch(() => undefined);
  });

  it("tells no failure when the history is gone and only the names stay", async () => {
    const { engine, kv } = await startedEngine();
    const host = await hostOf(engine, await filesOf(engine));
    const { remove } = kv;
    kv.remove = (key) =>
      key === "account-names" ? Promise.reject(new Error("disk full")) : remove(key);
    const { revision } = engine.state.get();
    await host.through("Delete history", accept("Delete"));
    expect(sessionsIn(engine)).toBe(0);
    expect(engine.state.get().revision).toBeGreaterThan(revision);
    expect(host.text()).not.toContain("could not be saved");
    await host.end();
    await engine.dispose();
  });

  it("says so when a restore cannot be written", async () => {
    const { engine, kv } = await startedEngine();
    const files = await filesOf(engine);
    await engine.purge();
    const host = await hostOf(engine, files);
    await host.through("Restore a backup", pick("mine.slvault"));
    kv.set = () => Promise.reject(new Error("disk full"));
    await host.press("Restore");
    expect(host.text()).toContain("The change to the history could not be saved");
    await host.end();
    await engine.dispose().catch(() => undefined);
  });

  it("tells no import after the history was deleted", async () => {
    const { engine } = await startedEngine();
    const host = await hostOf(engine, await filesOf(engine));
    await host.through("Import history", pick("mine.json"));
    expect(host.says("Nothing new in this file")).toBe(true);
    await host.through("Delete history", accept("Delete"));
    expect(host.says("Nothing new in this file")).toBe(false);
    await host.end();
    await engine.dispose();
  });
});
