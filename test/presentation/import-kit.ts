import { act } from "react";
import {
  createEngine,
  HISTORY_IMPORTERS,
  type KeyValue,
  memoryKeyValue,
  type Session,
  systemClock,
} from "../../src/index";
import type { StatsPageProps } from "../../src/presentation/index";
import { type MadeUpPlayFiles, madeUpPlayFiles, manualTime } from "../../src/testing/index";
import example from "../fixtures/importers/source-1/export.json";
import { holding } from "../history/changes";
import { at, session } from "../stats/plays";
import { click, key } from "./render";
import { until } from "./session-dialogs";
import { pageOver } from "./stats-page";

export const NOW = at("2026-12-23T21:40:00Z");
export const NUMBER = "76561190000000042";
export const ACCOUNT = "a".repeat(32);

/** A row of play as the first program exports it. */
export interface Row {
  readonly id?: string;
  readonly game: number;
  readonly name?: string;
  /** When it began, as an instant; `local` writes the clock's time alone. */
  readonly began: string;
  readonly minutes: number;
  readonly local?: boolean;
  /** Set on a change to the game's total. */
  readonly fix?: boolean;
}

const rowOf = (row: Row, at: number) => ({
  session_id: row.id ?? String(at + 1).padStart(32, "0"),
  game_id: String(row.game),
  game_name: row.name ?? `Game ${row.game}`,
  date_time: row.began,
  duration: row.minutes * 60,
  started_at_utc: row.local || row.fix ? null : Date.parse(`${row.began}Z`) / 1000,
  device_id: null,
  migrated: row.fix ? "manually-changed" : null,
});

/** The first program's exported file. */
export const exported = (rows: readonly Row[], more: Record<string, unknown> = {}) =>
  JSON.stringify({
    format: example.format,
    format_version: 1,
    exported_at: "2026-12-23T20:00:00Z",
    steam_id: NUMBER,
    games: [],
    sessions: rows.map(rowOf),
    ...more,
  });

/** The second program's database as the edition hands it over: local times only. */
export const tables = (rows: readonly Row[], more: Record<string, unknown> = {}) =>
  JSON.stringify({
    format: "source-2-tables",
    account: NUMBER,
    copied_at: "2026-12-23T20:00:00Z",
    tables: {
      migration: [{ id: 10 }],
      play_time: rows.map((row) => ({
        game_id: String(row.game),
        date_time: row.began,
        duration: row.minutes * 60,
        migrated: row.fix ? "manually-changed" : null,
      })),
      game_dict: rows.map((row) => ({
        game_id: String(row.game),
        name: row.name ?? `Game ${row.game}`,
      })),
    },
    ...more,
  });

export const played = (appId: number, start: string, minutes: number, over = {}): Session =>
  session(appId, at(`${start}:00Z`), minutes, { name: `Game ${appId}`, account: ACCOUNT, ...over });

/** The edition's folders: every file is in the downloads. */
const folders = (names: readonly string[], texts: Readonly<Record<string, string>>) => ({
  folder: async (path: string) => (path === "~" ? "/home/me" : "/home/me/Downloads"),
  read: async (path: string) => ({
    path,
    entries: names.map((name) => ({ name, path: `${path}/${name}`, folder: false })),
  }),
  saveText: async () => ({ ok: false, reason: "refused", message: "not here" }) as const,
  openText: async ({ path }: { readonly path: string }) => {
    const text = texts[path.split("/").at(-1) ?? ""];
    if (text === undefined) return { ok: false, reason: "gone", message: "No such file" } as const;
    return { ok: true, text } as const;
  },
});

export interface Device extends Omit<MadeUpPlayFiles, "chosen"> {
  /** The files in the downloads folder, by name: a program's. */
  readonly programs?: MadeUpPlayFiles["chosen"];
  /** The same for QuickLayer's own. */
  readonly own?: Readonly<Record<string, string>>;
}

/** What the history has before the page opens. */
export interface Before {
  readonly sessions?: readonly Session[];
  /** Where restore points go; null for an edition that keeps none. */
  readonly restorePoints?: KeyValue | null;
  /** The signed-in account. */
  readonly account?: string | null;
  readonly more?: Record<string, unknown>;
}

export async function engineOf(before: Before = {}) {
  const { sessions = [], restorePoints = memoryKeyValue(), account = ACCOUNT } = before;
  const engine = createEngine({
    kv: memoryKeyValue(holding(sessions, before.more)),
    storage: "memory",
    // The engine follows the account only beside a source of signals; this one sends none.
    source: { id: "quiet", start: () => ({ stop() {} }) },
    account: { current: () => account, onChange: () => () => {} },
    clock: systemClock,
    scheduler: manualTime().scheduler,
    ...(restorePoints && { data: { restorePoints } }),
  });
  await act(() => engine.start());
  return engine;
}

const chosenIn = (programs: NonNullable<Device["programs"]>) =>
  Object.fromEntries(
    Object.entries(programs).map(([name, text]) => [`/home/me/Downloads/${name}`, text]),
  );

/** The import's page over an engine with the history given, on the device told. */
export async function importing(
  device: Device = {},
  before: Before = {},
  props: Partial<StatsPageProps> = {},
) {
  const { programs = {}, own = {}, ...rest } = device;
  const playFiles = madeUpPlayFiles({
    accounts: { [NUMBER]: ACCOUNT },
    ...rest,
    chosen: chosenIn(programs),
  });
  const files = folders([...Object.keys(programs), ...Object.keys(own)], own);
  const engine = await engineOf(before);
  const page = await pageOver(engine, { screen: "import", files, playFiles, ...props });
  return { ...page, playFiles };
}

export type Page = Awaited<ReturnType<typeof importing>>;

const section = (page: Page, title: string) =>
  page.all(".sh-section").find((s) => s.querySelector(".sh-section__title")?.textContent === title);

const ROW = ":is(.sh-row,.sh-row__main):is([tabindex],button,[role])";

/** The rows of the section with that title, each as it reads. */
export const rows = (page: Page, title: string) =>
  [...(section(page, title)?.querySelectorAll(".sh-row") ?? [])].map((row) => ({
    label: row.querySelector(".sh-row__label")?.textContent,
    detail: row.querySelector(".sh-row__desc")?.textContent ?? undefined,
    value: row.querySelector(".sh-row__value")?.textContent ?? undefined,
  }));

/** Presses a row of a section, the focus on it as it is when a controller does. */
export async function pressIn(page: Page, title: string, row: string) {
  const stops = [...(section(page, title)?.querySelectorAll<HTMLElement>(ROW) ?? [])];
  const stop = stops.find((el) => el.textContent?.includes(row));
  await act(async () => stop?.focus());
  await click(stop);
}

/** The programs, by their names. */
export const [FIRST, SECOND] = HISTORY_IMPORTERS.map(({ name }) => name);

/** Picks a file of the first folder for a program. */
export async function pick(page: Page, program: string, name: string) {
  await pressIn(page, program, "Choose a file");
  await until(() => shown(page, ".sh-modal"));
  await until(() => {
    if (!page.c.textContent?.includes(name)) throw new Error("not listed yet");
  });
  await page.press("[role=option], .sh-modal .sh-row [tabindex], .sh-modal .sh-row", name);
}

export function shown(page: Page, selector: string) {
  if (page.all(selector).length === 0) throw new Error(`${selector} is not shown`);
}

const current = (page: Page) =>
  page.c.querySelector("[aria-current=step] .sh-steps__label")?.textContent;

/** Waits for the step of that name. */
export const step = (page: Page, name: string) =>
  until(() => {
    if (current(page) !== name) throw new Error(`at ${current(page)}: ${page.c.textContent}`);
  });

/** The four numbers a preview opens with. */
export const counts = (page: Page) =>
  page.all(".sh-metric").map((m) => m.querySelector(".sh-metric__value")?.textContent);

/** What the page says did not go as asked, once it does. */
export async function said(page: Page) {
  await until(() => shown(page, ".ql-import-said"));
  return {
    title: page.texts(".ql-import-said .sh-banner__title")[0],
    body: page.texts(".ql-import-said .sh-banner__body")[0],
  };
}

export const result = (page: Page) => ({
  title: page.texts(".sh-banner__title")[0],
  body: page.texts(".sh-banner__body")[0],
});

export const held = (page: Page) => page.engine.historyView()?.view.sessions ?? [];

export const focused = () => document.activeElement?.textContent;

interface Checking {
  readonly device?: Device;
  readonly before?: Before;
  /** What the file has beside its rows. */
  readonly more?: Record<string, unknown>;
  readonly props?: Partial<StatsPageProps>;
}

/** The page with a file of the first program already read, at its preview. */
export async function checking(
  rowsOf: readonly Row[],
  { device, before, more, props }: Checking = {},
) {
  const page = await importing(
    { ...device, programs: { "a.json": exported(rowsOf, more) } },
    before,
    props,
  );
  await pick(page, FIRST, "a.json");
  await step(page, "Check");
  return page;
}

/** Presses the preview's button and waits for the result. */
export async function store(page: Page, name = "Add") {
  await page.press(".sh-btn", name);
  await step(page, "Done");
}

/** B where the focus is: a dialog takes it from inside, a level as the client hands it over. */
export const back = () => {
  const levels = [...document.querySelectorAll(".ql-level")];
  const dialog = document.querySelector("[role=dialog]");
  return key(dialog ? document.activeElement : levels.at(-1), "Escape");
};
