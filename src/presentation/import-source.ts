// A program's file on its way to the preview: its text from the edition, the importer's stages
// over it, and what the page keeps of it while the user chooses.
import {
  type HistoryImporter,
  importerFor,
  type ImportRefusal,
  type LibraryShortcut,
  openImport,
  type PlayFileReason,
  type PlayFilesPort,
  type PlayText,
  type ReadContext,
  readImport,
  recognizeImport,
  type SourceReading,
  systemScheduler,
} from "../index";

/** What the user chose to import: the program, and how its text is read. */
export interface ChosenPlay {
  readonly importer: HistoryImporter;
  /** The file's name; none for the history found on the device. */
  readonly file?: string;
  readonly text: () => Promise<PlayText>;
}

/** Two time zones a file's local times could be read in. */
export interface ClocksApart {
  /** The one the first import kept, which every import uses. */
  readonly kept: string;
  /** The one the device is in now. */
  readonly here: string;
}

/** A file read, with what the page shows and stores it by. */
export interface ProgramPlay {
  readonly importer: HistoryImporter;
  readonly port: PlayFilesPort;
  readonly file?: string;
  readonly reading: SourceReading;
  readonly shortcuts: readonly LibraryShortcut[];
  /** The games the user linked at an earlier import, the ones this device still has. */
  readonly links: Links;
  /** Set where the file has local times and the device is no longer where they are read. */
  readonly clocks?: ClocksApart;
}

/** This device's app id for each game the user linked, by the game's `key`. */
export type Links = Readonly<Record<string, number>>;

/** Why a file is not read; `other` is the program it is of, when it is another's. */
export interface Unread {
  readonly refused: PlayFileReason;
  readonly importer: HistoryImporter;
  readonly other?: HistoryImporter;
}

type Zone = Awaited<ReturnType<PlayFilesPort["timeZone"]>>;

/** A time zone by the name the runtime gives it: one zone may have two. */
const zoneName = (timeZone?: string) =>
  new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions().timeZone;

function clocksOf(reading: SourceReading, zone: Zone): ClocksApart | undefined {
  if (!reading.timeZone || !zone?.kept) return undefined;
  const [kept, here] = [zoneName(zone.timeZone), zoneName()];
  return kept === here ? undefined : { kept, here };
}

function unread(
  refused: ImportRefusal,
  text: string,
  importer: HistoryImporter,
  importers: readonly HistoryImporter[],
): Unread {
  const other = refused === "not-this-source" ? importerFor(text, importers) : null;
  return { refused, importer, ...(other && { other }) };
}

function rowsOf(text: string, importer: HistoryImporter) {
  const open = openImport(text, importer);
  return typeof open === "string" ? open : recognizeImport(open);
}

/** Lets the page draw that it is reading before a long text holds it. */
const drawn = () => new Promise<void>((done) => void systemScheduler.setTimeout(done, 0));

async function contextOf(port: PlayFilesPort, importer: HistoryImporter) {
  const [zone, shortcuts, links] = await Promise.all([
    port.timeZone(),
    port.shortcuts?.() ?? null,
    port.links?.(importer) ?? {},
  ]);
  const context: ReadContext = {
    account: (number) => port.account(number),
    shortcuts: async () => shortcuts,
    ...(zone && { timeZone: zone.timeZone }),
  };
  return { zone, context, links, shortcuts: shortcuts ?? [] };
}

/** The links to games this device still has: its shortcuts, and the games with play here. */
function linksHere(
  links: Links,
  { games }: SourceReading,
  isHere: (appId: number) => boolean,
): Links {
  const asked = new Set(games.filter(({ appId }) => appId === null).map(({ key }) => key));
  return Object.fromEntries(
    Object.entries(links).filter(([key, appId]) => asked.has(key) && isHere(appId)),
  );
}

/** Reads what the user chose, up to what the preview is made of. */
export async function readPlay(
  { importer, file, text }: ChosenPlay,
  port: PlayFilesPort,
  importers: readonly HistoryImporter[],
  isPlayed: (appId: number) => boolean,
): Promise<ProgramPlay | Unread> {
  const [answer] = await Promise.all([text(), drawn()]);
  if (!answer.ok) return { refused: answer.reason, importer };
  const known = rowsOf(answer.text, importer);
  if (typeof known === "string") return unread(known, answer.text, importer, importers);
  const { zone, context, shortcuts, links } = await contextOf(port, importer);
  const reading = await readImport(known, context);
  if (typeof reading === "string") return { refused: reading, importer };
  const isHere = (appId: number) => isPlayed(appId) || shortcuts.some((s) => s.appId === appId);
  return {
    importer,
    port,
    file,
    reading,
    shortcuts,
    links: linksHere(links, reading, isHere),
    clocks: clocksOf(reading, zone),
  };
}
