// A game's progress and the settings, as an edition would give them, for the save reading's tests.
import type { SavesSource, SessionStart } from "@open-gaming-tools/game-progress";
import type { ShSettingsPort, ShSettingValue } from "@shelveslabs/ui";
import { vi } from "vitest";
import { createStore, DAY, type PlayHistory } from "../../src/index";

export const settle = () => new Promise((done) => setTimeout(done, 0));
export const START = Date.UTC(2026, 11, 20, 20);

export type Values = Record<string, ShSettingValue>;

/** Settings that keep what is written, or refuse everything with `refusal`. */
export function settingsPort(initial: Values = {}, refusal?: string) {
  let values = initial;
  const writes: string[] = [];
  const listeners = new Set<(snapshot: Values) => void>();
  const port: ShSettingsPort = {
    get: () => values,
    set(id, value) {
      if (refusal) return { status: "refused", reason: refusal };
      writes.push(`${id}=${value}`);
      values = { ...values, [id]: value };
      for (const listener of listeners) listener(values);
      return { status: "ok" };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  return { port, writes };
}

export const STATUS = {
  list: "ready" as const,
  checkedAt: 1000,
  updatedAt: 1000,
  known: 3,
  installed: 5,
  usedBytes: 1,
  budgetBytes: 2,
  problem: null as string | null,
  steamFound: true,
};

export const LOOK: SessionStart = {
  appId: 620,
  installed: true,
  known: true,
  proton: true,
  steamIds: [620, 621],
  files: 1,
  bytes: 1,
  lastSaveAt: START - 6 * DAY,
  places: [],
  complete: true,
  tracking: true,
};

export const changes = (saved: boolean) => ({
  appId: 620,
  tracking: true,
  startedAt: START,
  complete: true,
  saved: saved as boolean | null,
  savesSeen: saved ? 1 : 0,
  changedFiles: saved ? 1 : 0,
  addedFiles: 0,
  removedFiles: 0,
  lastSaveAt: null,
});

/** Saves whose calls are recorded; `look` is what a session starts with. */
export function savesSource(look: SessionStart = LOOK) {
  return {
    status: vi.fn(async () => STATUS),
    refresh: vi.fn(async () => ({ ...STATUS, fetched: "updated" as const })),
    saves: vi.fn(async () => look),
    sessionStart: vi.fn(async () => look),
    sessionCheck: vi.fn(async () => changes(true)),
    sessionEnd: vi.fn(async () => changes(true)),
    clear: vi.fn(async () => ({ ...STATUS, list: "missing" as const, cleared: true })),
  } satisfies SavesSource;
}

export type Running = { appId: number; start: number } | null;

/** An engine whose running game the test changes. */
export function runningEngine(view: Partial<PlayHistory> = {}, accounts: readonly string[] = []) {
  const state = createStore({ revision: 0, account: accounts[0] ?? null });
  let running: Running = null;
  const history = { device: "", sessions: [], open: [], daily: [], ...view };
  return {
    state,
    current: () => running,
    accounts: () => accounts,
    historyView: () => ({ now: START, view: history }),
    async run(next: Running) {
      running = next;
      state.set({ ...state.get(), revision: state.get().revision + 1 });
      await settle();
    },
  };
}
