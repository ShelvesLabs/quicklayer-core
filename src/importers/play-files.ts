// The edition's side of an import: it finds the histories other programs keep on the device and
// reads the file the user picks. The core gets their text and never a path.
import type { LibraryShortcut } from "./games";
import type { HistoryImporter, ImportRefusal } from "./importer";

/**
 * One account's history another program keeps on this device.
 * @since 0.3.0
 */
export interface KeptPlay {
  /** The account's number there, for {@link PlayFilesPort.readKept} and
   *  {@link PlayFilesPort.account}; it is never shown or stored. */
  readonly account: string;
  /** Its size, in bytes. */
  readonly size: number;
  /** When it last changed, in ms since the epoch. */
  readonly modified: number;
}

/**
 * Why the edition gives no text. Beside the reasons an importer has: the database has a change
 * left half done (`unsettled`) or changed during every copy (`in-use`); the file is gone
 * (`missing`) or may not be read (`unreadable`); an archive has names that lead out of it
 * (`unsafe`); there is no space for a copy (`no-room`); the device reads no database
 * (`unsupported`); the reading was ended by `stop` (`stopped`), took too long (`timed-out`) or
 * met another one (`busy`); or it did not answer (`failed`, `bad-request`).
 * @since 0.3.0
 */
export type PlayFileReason =
  | ImportRefusal
  | "unsettled"
  | "in-use"
  | "missing"
  | "unreadable"
  | "unsafe"
  | "no-room"
  | "unsupported"
  | "stopped"
  | "timed-out"
  | "busy"
  | "failed"
  | "bad-request";

/**
 * A history's text as `openImport` takes it, or why there is none.
 * @since 0.3.0
 */
export type PlayText =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: PlayFileReason };

/**
 * What an edition binds to import from other programs. Without it the views offer none of them.
 * No call rejects.
 * @since 0.3.0
 */
export interface PlayFilesPort {
  /** The histories the importer's program keeps on this device, one for each account; none is
   *  opened to find out. */
  find(importer: HistoryImporter): Promise<readonly KeptPlay[]>;
  /** Reads the history of one account found. */
  readKept(importer: HistoryImporter, account: string): Promise<PlayText>;
  /** Reads the file the user picked. */
  readChosen(importer: HistoryImporter, path: string): Promise<PlayText>;
  /** Ends the reading in course, which answers `stopped`. */
  stop(): void;
  /** The id in this history of the account of that number; null for a number the edition does not
   *  take. */
  account(number: string): Promise<string | null>;
  /** The time zone local times are read in, and whether an earlier import kept it; null when that
   *  could not be told, and then no local time is read. */
  timeZone(): Promise<{ readonly timeZone: string; readonly kept: boolean } | null>;
  /** Keeps the time zone for every later import; false when it could not, or another is kept. */
  keepTimeZone(timeZone: string): Promise<boolean>;
  /** The games the user linked at an earlier import from the program: this device's app id for each
   *  game's `key`. They are the choices the next one starts with. */
  links?(importer: HistoryImporter): Promise<Readonly<Record<string, number>>>;
  /** Keeps those links in place of the ones kept before. */
  keepLinks?(importer: HistoryImporter, links: Readonly<Record<string, number>>): Promise<void>;
  /** This device's shortcuts; null, or left out, where the client's library does not answer. */
  shortcuts?(): Promise<readonly LibraryShortcut[] | null>;
}
