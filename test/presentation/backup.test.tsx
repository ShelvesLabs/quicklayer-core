import { ShProvider } from "@shelveslabs/ui";
import { act, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { type Engine, type KeyValue, memoryKeyValue, type RecoveryState } from "../../src/index";
import {
  BackupActions,
  type BackupEngine,
  RecoveryOffer,
  RestorePoints,
} from "../../src/presentation/backup";
import { backupSettings, type HistoryFiles, viewsInEnglish } from "../../src/presentation/index";
import { createStore } from "../../src/shared/store";
import { flush, T0 } from "../helpers";
import { folderDisk, rowNamed } from "./disk";
import { startedEngine } from "./kit";
import { byText, click, mount } from "./render";

const t = viewsInEnglish;
const settle = () => act(flush);

const inProvider = (children: ReactNode) => (
  <ShProvider pluginId="panel" surface="qam">
    {children}
  </ShProvider>
);

const button = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-btn")].find(
    (b) => b.textContent === text || b.getAttribute("aria-label") === text,
  );

/** A place for restore points whose writes all fail, as a full disk. */
const unwritable: KeyValue = {
  get: async () => undefined,
  set: async () => {
    throw new Error("disk full");
  },
  remove: async () => undefined,
};

async function backupActions(engine: Engine, files: HistoryFiles) {
  const view = await mount(inProvider(<BackupActions engine={engine} files={files} t={t} />));
  await settle();
  return view;
}

async function saveBackup(c: HTMLElement) {
  await click(button(c, "Back up everything"));
  await settle();
  await click(button(c, "Save"));
  await settle();
}

async function openBackup(c: HTMLElement, name: string) {
  await click(button(c, "Restore a backup"));
  await settle();
  await click(rowNamed(c, name));
  await settle();
}

describe("the backup actions", () => {
  it("save the whole backup and show what one brings back before restoring it", async () => {
    const { engine } = await startedEngine("week-of-play");
    const disk = folderDisk();
    const view = await backupActions(engine, disk.files);
    const c = view.container;
    await saveBackup(c);
    expect(byText(c, "Saved as quicklayer-2026-10-15.slvault")).toBeDefined();
    await openBackup(c, "quicklayer-2026-10-15.slvault");
    expect(c.textContent).toMatch(/Backup of .+: \d+ sessions · \d+ daily totals/);
    await click(button(c, "Restore"));
    await settle();
    expect(byText(c, "Nothing new in this file")).toBeDefined();
    expect(disk.asked).toEqual([
      "save quicklayer-2026-10-15.slvault in /home/deck/Downloads",
      "open /home/deck/Downloads/quicklayer-2026-10-15.slvault",
    ]);
    await view.unmount();
    await engine.dispose();
  });

  it("tell what a restore leaves in doubt, before and after it", async () => {
    const { engine } = await startedEngine("week-of-play");
    const own = engine.historyView()?.view.sessions.at(-1);
    if (!own) throw new Error("nothing played");
    const backup = await engine.backupFile();
    await engine.purge();
    const { appId, start, end } = own;
    const session = { id: "a", appId, start: start + 1000, end, activeMs: 60_000 };
    const plan = { origin: "notebook", sessions: [session], days: [], totals: [], leftOut: [] };
    expect(await engine.importPlan(plan)).toMatchObject({ sessions: 1 });
    const text = backup?.ok ? backup.text : "";
    const view = await backupActions(engine, folderDisk({ "mine.slvault": text }).files);
    const c = view.container;
    await openBackup(c, "mine.slvault");
    const doubt = "1 entry in doubt, left out";
    expect(byText(c, doubt)).toBeDefined();
    await click(button(c, "Restore"));
    await settle();
    expect(c.textContent).toMatch(/Sessions imported: \d+/);
    expect(c.textContent).toContain(doubt);
    expect(engine.historyView()?.view.sessions.some((s) => s.origin)).toBe(false);
    await view.unmount();
    await engine.dispose();
  });

  it("tell the sessions this device would fold, unless the settings come too", async () => {
    const settings = { get: () => ({ retentionDays: 90 }), set: () => undefined };
    const { engine } = await startedEngine("busy-month", undefined, { settings });
    engine.updateSettings({ retentionDays: 90 });
    const backup = await engine.backupFile();
    const text = backup?.ok ? backup.text : "";
    await engine.purge();
    engine.updateSettings({ retentionDays: 7 });
    const view = await backupActions(engine, folderDisk({ "mine.slvault": text }).files);
    const c = view.container;
    await openBackup(c, "mine.slvault");
    expect(c.textContent).toMatch(/This device keeps 7 days of sessions: \d+ older ones become/);
    await click(c.querySelector('[role="switch"]') ?? undefined);
    expect(c.textContent).not.toContain("This device keeps");
    await view.unmount();
    await engine.dispose();
  });

  it("ask before restoring without a restore point", async () => {
    const { engine } = await startedEngine("week-of-play", undefined, {
      restorePoints: unwritable,
    });
    const view = await backupActions(engine, folderDisk().files);
    const c = view.container;
    await saveBackup(c);
    await openBackup(c, "quicklayer-2026-10-15.slvault");
    await click(button(c, "Restore"));
    await settle();
    expect(byText(c, "Could not save a restore point, so nothing was changed")).toBeDefined();
    await click(button(c, "Continue without a restore point"));
    await settle();
    expect(byText(c, "Nothing new in this file")).toBeDefined();
    expect(button(c, "Continue without a restore point")).toBeUndefined();
    await view.unmount();
    await engine.dispose();
  });

  it("say so when the file is not a backup", async () => {
    const { engine } = await startedEngine("first-run");
    const view = await backupActions(engine, folderDisk({ "other.slvault": "{}" }).files);
    await openBackup(view.container, "other.slvault");
    expect(byText(view.container, "Not a QuickLayer backup")).toBeDefined();
    await view.unmount();
    await engine.dispose();
  });
});

describe("the restore points", () => {
  it("are not drawn where the edition keeps none", async () => {
    const { engine } = await startedEngine("week-of-play");
    const view = await mount(inProvider(<RestorePoints engine={engine} t={t} />));
    await settle();
    expect(view.container.textContent).toBe("");
    await view.unmount();
    await engine.dispose();
  });

  it("list the ones made and bring the history back from one", async () => {
    const { engine } = await startedEngine("week-of-play", undefined, {
      restorePoints: memoryKeyValue(),
    });
    const view = await mount(inProvider(<RestorePoints engine={engine} t={t} />));
    await settle();
    const c = view.container;
    expect(byText(c, "No restore points yet")).toBeDefined();
    await click(button(c, "Make a restore point"));
    await settle();
    expect(c.textContent).toMatch(/Made by you · \d+ KB/);
    await click(button(c, "Restore"));
    await settle();
    expect(c.textContent).toMatch(/History restored to /);
    await view.unmount();
    await engine.dispose();
  });
});

describe("a point brought back", () => {
  it("asks before going on when no point of the history as it is can be saved", async () => {
    const kept = memoryKeyValue();
    let full = false;
    const place: KeyValue = {
      get: (key) => kept.get(key),
      set: async (key, value) => {
        if (full) throw new Error("disk full");
        await kept.set(key, value);
      },
      remove: (key) => kept.remove(key),
    };
    const { engine } = await startedEngine("week-of-play", undefined, { restorePoints: place });
    const view = await mount(inProvider(<RestorePoints engine={engine} t={t} />));
    await settle();
    const c = view.container;
    await click(button(c, "Make a restore point"));
    await settle();
    full = true;
    await click(button(c, "Restore"));
    await settle();
    expect(byText(c, "Could not save a restore point, so nothing was changed")).toBeDefined();
    await click(button(c, "Continue without a restore point"));
    await settle();
    expect(c.textContent).toMatch(/History restored to /);
    await view.unmount();
    await engine.dispose();
  });
});

describe("the recovery offer", () => {
  it("asks once whether to restore the point offered or to start over", async () => {
    const recovery = createStore<RecoveryState>({
      offer: { id: "a", createdAt: T0, bytes: 2048, made: "automatic" },
    });
    const answers: boolean[] = [];
    const engine = {
      recovery,
      answerRecovery: async (restore: boolean) => {
        answers.push(restore);
        recovery.set({ offer: null });
      },
    } as unknown as BackupEngine;
    const view = await mount(inProvider(<RecoveryOffer engine={engine} t={t} />));
    const c = view.container;
    expect(byText(c, "The history could not be read")).toBeDefined();
    await click(button(c, "Restore it"));
    await settle();
    expect(answers).toEqual([true]);
    expect(c.textContent).toBe("");
    await view.unmount();
  });

  it("goes on without a new restore point only once asked", async () => {
    const recovery = createStore<RecoveryState>({
      offer: { id: "a", createdAt: T0, bytes: 2048, made: "automatic" },
      noRestorePoint: true,
    });
    const answers: unknown[] = [];
    const engine = {
      recovery,
      answerRecovery: async (restore: boolean, options: unknown) => {
        answers.push([restore, options]);
      },
    } as unknown as BackupEngine;
    const view = await mount(inProvider(<RecoveryOffer engine={engine} t={t} />));
    const c = view.container;
    expect(button(c, "Restore it")).toBeUndefined();
    await click(button(c, "Continue without a restore point"));
    await settle();
    expect(answers).toEqual([[true, { withoutRestorePoint: true }]]);
    await view.unmount();
  });
});

describe("the settings a backup carries", () => {
  it("come back through the port's write, only for declared fields of their type", () => {
    const written: [string, unknown][] = [];
    const values = backupSettings({
      get: () => ({ retentionDays: 30 }),
      set: (id, value) => {
        written.push([id, value]);
        return { status: "ok" };
      },
    });
    expect(values.get()).toEqual({ retentionDays: 30 });
    values.set({ retentionDays: 7, showCards: "yes", elsewhere: true });
    expect(written).toEqual([["retentionDays", 7]]);
  });
});
