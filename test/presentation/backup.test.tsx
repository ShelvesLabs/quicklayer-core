import { ShProvider } from "@shelveslabs/ui";
import { act, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { type Engine, type KeyValue, memoryKeyValue, type RecoveryState } from "../../src/index";
import { translator } from "../../src/i18n/translate";
import {
  BackupActions,
  type BackupEngine,
  mergedLines,
  RecoveryOffer,
  RestorePoints,
} from "../../src/presentation/backup";
import {
  backupSettings,
  CATALOGS,
  type HistoryFiles,
  viewsInEnglish,
} from "../../src/presentation/index";
import { createStore } from "../../src/shared/store";
import { flush, T0 } from "../helpers";
import { folderDisk, rowNamed } from "./disk";
import { startedEngine } from "./kit";
import { byText, click, mount } from "./render";

const t = viewsInEnglish;
const settle = () => act(flush);

const TRIES = 500;

/** What `find` gives once the screen has it, however long the engine takes to answer. */
async function shown<T>(find: () => T | null | undefined | false): Promise<T> {
  for (let left = TRIES; left > 0; left--) {
    const found = find();
    if (found) return found;
    await settle();
  }
  throw new Error("never shown");
}

const says = (c: HTMLElement, text: RegExp) => shown(() => text.test(c.textContent ?? ""));

const inProvider = (children: ReactNode) => (
  <ShProvider pluginId="panel" surface="qam">
    {children}
  </ShProvider>
);

const button = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-btn")].find(
    (b) => b.textContent === text || b.getAttribute("aria-label") === text,
  );

/** Presses the button with this text once it is on screen and can be pressed. */
const press = async (c: HTMLElement, text: string) => {
  const ready = () => {
    const found = button(c, text);
    return found?.matches(':disabled, [aria-disabled="true"]') ? undefined : found;
  };
  await click(await shown(ready));
};

/** A place for restore points whose writes all fail, as a full disk. */
const unwritable: KeyValue = {
  get: async () => undefined,
  set: async () => {
    throw new Error("disk full");
  },
  remove: async () => undefined,
};

async function backupActions(engine: Engine, files: HistoryFiles) {
  return mount(inProvider(<BackupActions engine={engine} files={files} t={t} />));
}

async function saveBackup(c: HTMLElement) {
  await press(c, "Back up everything");
  await press(c, "Save");
  await says(c, /Saved as quicklayer-2026-10-15\.slvault/);
}

async function openBackup(c: HTMLElement, name: string) {
  await press(c, "Restore a backup");
  await click(await shown(() => rowNamed(c, name)));
}

/** An engine over a copy of what `first` keeps: the same history on the same device. */
async function sameHistory(first: Awaited<ReturnType<typeof startedEngine>>) {
  // The backup waits for the history to be written.
  await first.engine.backupFile();
  const copy = memoryKeyValue(structuredClone(first.kv.dump()));
  return startedEngine("first-run", undefined, undefined, copy);
}

describe("the backup actions", () => {
  it("save the whole backup and show what one brings back before restoring it", async () => {
    const { engine } = await startedEngine("week-of-play");
    const disk = folderDisk();
    const view = await backupActions(engine, disk.files);
    const c = view.container;
    await saveBackup(c);
    await openBackup(c, "quicklayer-2026-10-15.slvault");
    await says(c, /Backup of .+: \d+ sessions · \d+ daily totals/);
    await press(c, "Restore");
    await shown(() => byText(c, "Nothing new in this file"));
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
    await shown(() => byText(c, doubt));
    await press(c, "Restore");
    await says(c, /Sessions imported: \d+/);
    expect(c.textContent).toContain(doubt);
    expect(engine.historyView()?.view.sessions.some((s) => s.origin)).toBe(false);
    await view.unmount();
    await engine.dispose();
  });

  it("name the state and the notes a backup brings alone, instead of no sessions", async () => {
    const from = await startedEngine("week-of-play");
    const { engine } = await sameHistory(from);
    const played = from.engine.historyView()?.view.sessions.at(-1);
    if (!played) throw new Error("nothing played");
    await from.engine.setGameState(played.appId, "finished");
    await from.engine.setNote({ appId: played.appId }, "Bring rope");
    await from.engine.setNote({ session: played.id }, "Beat the warden");
    const backup = await from.engine.backupFile();
    const text = backup?.ok ? backup.text : "";
    const view = await backupActions(engine, folderDisk({ "mine.slvault": text }).files);
    const c = view.container;
    await openBackup(c, "mine.slvault");
    await press(c, "Restore");
    await shown(() => byText(c, "1 game state · 2 notes"));
    expect(engine.historyView()?.view.notes?.games.map(({ text }) => text)).toEqual(["Bring rope"]);
    await view.unmount();
    await engine.dispose();
    await from.engine.dispose();
  });

  it("tell the sessions a restore deletes here, before and after it", async () => {
    const { engine } = await startedEngine("week-of-play");
    const whole = engine.exportFile()?.text ?? "";
    const [first] = engine.historyView()?.view.sessions ?? [];
    const without = { withoutRestorePoint: true };
    expect(await engine.removeForGood([first.id], without)).toBe(true);
    const backup = await engine.backupFile();
    await engine.purge();
    await engine.importText(whole, without);
    const text = backup?.ok ? backup.text : "";
    const view = await backupActions(engine, folderDisk({ "mine.slvault": text }).files);
    const c = view.container;
    await openBackup(c, "mine.slvault");
    await shown(() => byText(c, "This file deletes 1 session kept here"));
    await press(c, "Restore");
    await says(c, /1 session deleted here, as the file asks/);
    expect(engine.historyView()?.view.sessions.map((s) => s.id)).not.toContain(first.id);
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
    await says(c, /This device keeps 7 days of sessions: \d+ older ones become/);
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
    await press(c, "Restore");
    await shown(() => byText(c, "Could not save a restore point, so nothing was changed"));
    await press(c, "Continue without a restore point");
    await shown(() => byText(c, "Nothing new in this file"));
    expect(button(c, "Continue without a restore point")).toBeUndefined();
    await view.unmount();
    await engine.dispose();
  });

  it("say so when the file is not a backup", async () => {
    const { engine } = await startedEngine("first-run");
    const view = await backupActions(engine, folderDisk({ "other.slvault": "{}" }).files);
    await openBackup(view.container, "other.slvault");
    await shown(() => byText(view.container, "Not a QuickLayer backup"));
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
    const c = view.container;
    await shown(() => byText(c, "No restore points yet"));
    await press(c, "Make a restore point");
    await says(c, /Made by you · \d+ KB/);
    await press(c, "Restore");
    await says(c, /Restore the history from /);
    await press(c, "Restore");
    await says(c, /History restored to /);
    await view.unmount();
    await engine.dispose();
  });
});

describe("a point removed", () => {
  const automatic = async (made = 2) => {
    const { engine } = await startedEngine("week-of-play", undefined, {
      restorePoints: memoryKeyValue(),
    });
    const text = engine.exportFile()?.text ?? "";
    for (let i = 0; i < made; i++) await engine.importText(text);
    const view = await mount(inProvider(<RestorePoints engine={engine} t={t} />));
    const c = view.container;
    await says(c, /Automatic · \d+ KB/);
    const close = async () => {
      await view.unmount();
      await engine.dispose();
    };
    const rows = () => c.querySelectorAll(".sh-row__after").length;
    return { engine, c, rows, close };
  };

  it("asks first, an automatic one too, and leaves the focus at the next place", async () => {
    const { engine, c, rows, close } = await automatic();
    expect(rows()).toBe(2);
    await press(c, "Remove");
    await says(c, /Remove this restore point\?/);
    expect(await engine.restorePoints()).toHaveLength(2);
    await press(c, "Cancel");
    await press(c, "Remove");
    await press(c, "Remove");
    await shown(() => rows() === 1);
    expect(document.activeElement?.textContent).toBe("Remove");
    await press(c, "Remove");
    await press(c, "Remove");
    await says(c, /No restore points yet/);
    expect(document.activeElement?.textContent).toBe("Make a restore point");
    await close();
  });

  it("asks for the focus after each removal, whichever point it was", async () => {
    const { c, rows, close } = await automatic(4);
    const rowsNow = () => [...c.querySelectorAll<HTMLElement>(".sh-row")];
    // In each row and, once asked, in the question drawn in its place.
    const removeIn = (at: number) =>
      [...c.querySelectorAll<HTMLElement>(".sh-btn")].filter((b) => b.textContent === "Remove")[at];
    const pressRemove = async (at: number) => {
      removeIn(at).focus();
      await click(removeIn(at));
    };
    const removeAt = async (at: number) => {
      const left = rows() - 1;
      await pressRemove(at);
      await pressRemove(at);
      await shown(() => rows() === left);
      return rowsNow().findIndex((row) => row.contains(document.activeElement));
    };
    expect(rows()).toBe(4);
    expect(await removeAt(1)).toBe(1);
    expect(await removeAt(0)).toBe(0);
    expect(await removeAt(1)).toBe(0);
    for (const _again of ["once", "twice"]) {
      expect(await removeAt(0)).toBe(-1);
      expect(document.activeElement?.textContent).toBe("Make a restore point");
      await press(c, "Make a restore point");
      await shown(() => rows() === 1);
    }
    await close();
  });

  it("says when it could not be", async () => {
    const { engine, c, rows, close } = await automatic();
    for (const { id } of (await engine.restorePoints()) ?? []) await engine.removeRestorePoint(id);
    await press(c, "Remove");
    await press(c, "Remove");
    await says(c, /could not be saved/);
    await shown(() => rows() === 0);
    await close();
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
    const c = view.container;
    await press(c, "Make a restore point");
    await says(c, /Made by you/);
    full = true;
    await press(c, "Restore");
    await says(c, /Restore the history from /);
    await press(c, "Restore");
    await shown(() => byText(c, "Could not save a restore point, so nothing was changed"));
    await press(c, "Continue without a restore point");
    await says(c, /History restored to /);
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
    await shown(() => byText(c, "The history could not be read"));
    await press(c, "Restore it");
    await shown(() => c.textContent === "");
    expect(answers).toEqual([true]);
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
    await press(c, "Continue without a restore point");
    await shown(() => answers.length > 0);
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

describe("what a merge says it brought", () => {
  const nothing = { sessions: 0, daily: 0, malformed: 0 };

  it("counts corrections, earlier time, states and notes, each in its own words", () => {
    expect(mergedLines({ ...nothing, revised: 1 }, t)).toEqual(["1 change to sessions"]);
    expect(mergedLines({ ...nothing, revised: 2, earlier: 1, states: 3, notes: 1 }, t)).toEqual([
      "2 changes to sessions",
      "1 total of earlier time",
      "3 game states",
      "1 note",
    ]);
    expect(mergedLines({ ...nothing, sessions: 4, states: 1, doubtful: 2 }, t)).toEqual([
      "Sessions imported: 4 · daily totals: 0",
      "1 game state",
      "2 entries in doubt, left out",
    ]);
    expect(mergedLines(nothing, t)).toEqual(["Nothing new in this file"]);
  });

  it("says them in Portuguese too", () => {
    const [, portuguese] = CATALOGS;
    const report = { ...nothing, revised: 2, earlier: 2, states: 1, notes: 2 };
    expect(mergedLines(report, translator(portuguese))).toEqual([
      "2 mudanças em sessões",
      "2 totais de tempo anterior",
      "1 estado de jogo",
      "2 anotações",
    ]);
  });
});
