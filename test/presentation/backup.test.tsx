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
  [...c.querySelectorAll<HTMLElement>(".sh-btn")].find((b) => b.textContent === text);

/** Files that keep what is saved and open what was kept last. */
function keptFiles() {
  const asked: string[] = [];
  let kept: string | null = null;
  const files: HistoryFiles = {
    async saveText(request) {
      asked.push(`save ${request.suggestedName}`);
      kept = request.text;
      return { ok: true, name: request.suggestedName };
    },
    async openText(request) {
      asked.push(`open ${request.accept.join()}`);
      return kept === null
        ? { ok: false, reason: "cancelled", message: "Closed." }
        : { ok: true, text: kept };
    },
  };
  const open = (text: string) => {
    kept = text;
  };
  return { files, asked, open };
}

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

describe("the backup actions", () => {
  it("save the whole backup and show what one brings back before restoring it", async () => {
    const { engine } = await startedEngine("week-of-play");
    const kept = keptFiles();
    const view = await backupActions(engine, kept.files);
    const c = view.container;
    await click(button(c, "Back up everything"));
    await settle();
    expect(byText(c, "Saved as quicklayer-2026-10-15.slvault")).toBeDefined();
    await click(button(c, "Restore a backup"));
    await settle();
    expect(c.textContent).toMatch(/Backup of .+: \d+ sessions · \d+ daily totals/);
    await click(button(c, "Restore"));
    await settle();
    expect(byText(c, "Nothing new in this file")).toBeDefined();
    expect(kept.asked).toEqual(["save quicklayer-2026-10-15.slvault", "open .slvault"]);
    await view.unmount();
    await engine.dispose();
  });

  it("ask before restoring without a restore point", async () => {
    const { engine } = await startedEngine("week-of-play", undefined, {
      restorePoints: unwritable,
    });
    const view = await backupActions(engine, keptFiles().files);
    const c = view.container;
    await click(button(c, "Back up everything"));
    await settle();
    await click(button(c, "Restore a backup"));
    await settle();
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
    const kept = keptFiles();
    kept.open("{}");
    const view = await backupActions(engine, kept.files);
    await click(button(view.container, "Restore a backup"));
    await settle();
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
