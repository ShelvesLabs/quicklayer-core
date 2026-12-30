// A made-up program's file and an engine over memory, for the tests of the import's stages.
import { createEngine, type Engine } from "../../src/engine/engine";
import type { KeyValue } from "../../src/history/storage";
import type {
  HistoryImporter,
  ImportRefusal,
  ReadContext,
  RowSession,
  SourceRows,
} from "../../src/importers/index";
import {
  checkImport,
  namedNote,
  openImport,
  readImport,
  recognizeImport,
  recognizeJson,
  storeImport,
} from "../../src/importers/index";
import { memoryKeyValue } from "../../src/platform";
import { HOUR, MINUTE } from "../../src/shared/time";
import type { EarlierTime } from "../../src/history/earlier";
import { manualTime, T0 } from "../../src/testing/time";

export const ACCOUNT = "a".repeat(32);

/** A play as the made-up program writes it: when it began, in ms or by a clock on the wall, and
 *  for how many minutes. A play with a `kind` is of a sort only a later edition of it has. */
export interface Play {
  readonly id?: string;
  readonly game: string;
  readonly began?: number;
  readonly clock?: string;
  readonly minutes: number;
  readonly kind?: string;
  readonly on?: string;
}

export interface Notebook {
  readonly app: string;
  readonly edition: number;
  readonly owner?: string;
  /** When the file was written, in ms. */
  readonly written?: number;
  readonly games: readonly { readonly key: string; readonly title?: string; app?: number }[];
  readonly plays: readonly Play[];
  /** Minutes the user added to a game's total, or took from it. */
  readonly fixes?: readonly { readonly game: string; readonly minutes: number }[];
  /** Titles of the games on a shelf, and of those the program hides. */
  readonly shelved?: readonly string[];
  readonly hidden?: readonly string[];
}

const sessionOf = ({ id, game, began, clock, minutes, on }: Play): RowSession => ({
  ...(id !== undefined && { id }),
  ...(on !== undefined && { device: on }),
  game,
  ...(began !== undefined && { start: began }),
  ...(clock !== undefined && { localStart: clock }),
  activeMs: Math.round(minutes * MINUTE),
});

const minutesOf = (plays: readonly Play[]) => plays.reduce((sum, p) => sum + p.minutes, 0) * MINUTE;

const notesOf = ({ shelved = [], hidden = [] }: Notebook) => [
  ...namedNote("groups", shelved),
  ...namedNote("hidden-there", hidden),
];

const whoAndWhen = ({ owner, written }: Notebook) => ({
  ...(owner !== undefined && { account: owner }),
  ...(written !== undefined && { takenAt: written }),
});

function rowsOf(file: Notebook): SourceRows | ImportRefusal {
  if (!Array.isArray(file.plays)) return "damaged";
  const known = file.plays.filter((play) => play.kind === undefined);
  const plays = known.filter((play) => play.minutes > 0);
  const unknown = file.plays.filter((play) => play.kind !== undefined);
  return {
    ...whoAndWhen(file),
    games: file.games.map(({ key, title, app }) => ({ key, name: title, appId: app })),
    sessions: plays.map(sessionOf),
    totals: (file.fixes ?? []).map(({ game, minutes }) => ({ game, activeMs: minutes * MINUTE })),
    malformed: known.length - plays.length,
    unknown: { count: unknown.length, activeMs: minutesOf(unknown) },
    notes: notesOf(file),
  };
}

const MARK = { key: "app", format: "notebook", versionKey: "edition", versions: [2] };

/** The importer of the made-up program. */
export const notebook: HistoryImporter = {
  origin: "notebook",
  name: "Notebook",
  endings: [".json"],
  neverOpens: ["keys.json"],
  maxChars: 8192,
  recognize(text) {
    const known = recognizeJson(text, MARK);
    if (typeof known === "string") return known;
    const { version, root } = known;
    return { version, rows: () => rowsOf(root as unknown as Notebook) };
  },
};

export const file = (plays: readonly Play[], more: Partial<Notebook> = {}): string =>
  JSON.stringify({
    app: "notebook",
    edition: 2,
    owner: "1001",
    games: [
      { key: "moss", title: "Moss Valley", app: 1 },
      { key: "road", title: "Lantern Road", app: 2 },
    ],
    plays,
    ...more,
  });

export const play = (id: string, hoursAgo: number, more: Partial<Play> = {}): Play => ({
  id,
  game: "moss",
  began: T0 - hoursAgo * HOUR,
  minutes: 50,
  ...more,
});

/** The edition's side of a reading: the owner 1001 is the account the tests play as, and the
 *  client's library has answered with no shortcut. */
export const context: ReadContext = {
  account: async (number) => (number === "1001" ? ACCOUNT : null),
  shortcuts: async () => [],
};

/** The made-up program's importer with room for the largest files. */
export const roomy: HistoryImporter = { ...notebook, maxChars: 16 * 1024 * 1024 };

/** Another program that happens to write the same file: its play is kept apart from the first's. */
export const diary: HistoryImporter = { ...roomy, origin: "diary", name: "Diary" };

/** The first three stages of a text of the made-up program, or of the one given. */
export async function reading(
  text: string,
  edition: Partial<ReadContext> = {},
  importer: HistoryImporter = roomy,
) {
  const open = openImport(text, importer);
  if (typeof open === "string") throw new Error(open);
  const recognized = recognizeImport(open);
  if (typeof recognized === "string") throw new Error(recognized);
  const read = await readImport(recognized, { ...context, ...edition });
  if (typeof read === "string") throw new Error(read);
  return read;
}

export interface Edition {
  /** Where restore points go; null for an edition that keeps none. */
  readonly restorePoints?: KeyValue | null;
  /** The signed-in account. */
  readonly account?: string | null;
  readonly retentionDays?: number;
}

export async function engineWith(edition: Edition = {}) {
  const { restorePoints = memoryKeyValue(), account = ACCOUNT, retentionDays } = edition;
  const { clock, scheduler } = manualTime();
  const kv = memoryKeyValue();
  const engine = createEngine({
    kv,
    storage: "memory",
    // The engine follows the account only beside a source of signals; this one sends none.
    source: { id: "quiet", start: () => ({ stop() {} }) },
    account: { current: () => account, onChange: () => () => {} },
    clock,
    scheduler,
    ...(retentionDays && { settings: { retentionDays } }),
    ...(restorePoints && { data: { restorePoints } }),
  });
  await engine.start();
  return { engine, kv, clock };
}

/** The engine with the earlier time given in its history, as one that keeps it has. */
export const keepingTotals = (engine: Engine, earlier: readonly EarlierTime[] = []): Engine => ({
  ...engine,
  historyView() {
    const held = engine.historyView();
    return held && { ...held, view: { ...held.view, earlier } };
  },
});

/** Stores a text of the made-up program, as a confirmed import does. */
export async function imported(engine: Engine, text: string) {
  const check = await checkImport(engine, await reading(text));
  if (typeof check === "string") throw new Error(check);
  return storeImport(engine, check);
}
