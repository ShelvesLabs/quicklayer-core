// The files of other programs, given by a test or a preview in place of an edition's.
import type { LibraryShortcut } from "../importers/games";
import type { KeptPlay, PlayFileReason, PlayFilesPort, PlayText } from "../importers/play-files";

/**
 * A history on the made-up device: its text, or why it is not read.
 * @since 0.3.0
 */
export type MadeUpText = string | { readonly refused: PlayFileReason };

/**
 * What a made-up device holds.
 * @since 0.3.0
 */
export interface MadeUpPlayFiles {
  /** The histories programs keep on it, by the importer's `origin`. */
  readonly kept?: Readonly<Record<string, readonly (KeptPlay & { readonly text: MadeUpText })[]>>;
  /** The files to pick, by path; any other is `missing`. */
  readonly chosen?: Readonly<Record<string, MadeUpText>>;
  /** Each account's id in the history, by its number. */
  readonly accounts?: Readonly<Record<string, string>>;
  /** The device's own time zone; UTC when left out. */
  readonly deviceZone?: string;
  /** The time zone an earlier import kept; null for one that cannot be told. */
  readonly keptZone?: string | null;
  /** The device's shortcuts; null for a library that does not answer. */
  readonly shortcuts?: readonly LibraryShortcut[] | null;
  /** The games linked at an earlier import, by the importer's `origin`. */
  readonly links?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Waits for this before each text is given; without it, given at once. */
  readonly until?: () => Promise<void>;
}

/**
 * A {@link PlayFilesPort} over what a test gives it, which keeps the time zone and the links in
 * memory.
 * @since 0.3.0
 * @example
 * const playFiles = madeUpPlayFiles({ chosen: { "/home/me/export.json": text } });
 */
export function madeUpPlayFiles(device: MadeUpPlayFiles = {}): PlayFilesPort {
  let zone = device.keptZone;
  const linked = new Map(Object.entries(device.links ?? {}));
  let reading: { stopped: boolean } | null = null;

  async function read(text: MadeUpText | undefined): Promise<PlayText> {
    const own = { stopped: false };
    reading = own;
    await device.until?.();
    if (own.stopped) return { ok: false, reason: "stopped" };
    if (typeof text === "string") return { ok: true, text };
    return { ok: false, reason: text?.refused ?? "missing" };
  }

  const keptBy = (origin: string) => device.kept?.[origin] ?? [];
  return {
    find: async ({ origin }) =>
      keptBy(origin).map(({ account, size, modified }) => ({ account, size, modified })),
    readKept: ({ origin }, account) =>
      read(keptBy(origin).find((kept) => kept.account === account)?.text),
    readChosen: (_importer, path) => read(device.chosen?.[path]),
    stop() {
      if (reading) reading.stopped = true;
    },
    account: async (number) => device.accounts?.[number] ?? null,
    async timeZone() {
      if (zone === null) return null;
      return { timeZone: zone ?? device.deviceZone ?? "UTC", kept: zone !== undefined };
    },
    async keepTimeZone(timeZone) {
      if (zone !== undefined && zone !== timeZone) return false;
      zone = timeZone;
      return true;
    },
    links: async ({ origin }) => linked.get(origin) ?? {},
    async keepLinks({ origin }, links) {
      linked.set(origin, links);
    },
    shortcuts: async () => device.shortcuts ?? null,
  };
}
