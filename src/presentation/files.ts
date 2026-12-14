import type { ShFolder } from "@shelveslabs/ui/file-picker";

/** A refused file request. */
export interface FileRefusal {
  /** Always false. */
  readonly ok: false;
  /** Why it was refused, in the edition's words. */
  readonly reason: string;
  /** A readable reason, shown under the file actions. */
  readonly message: string;
}

/** Where the pickers start: the downloads folder of the user's home, where a file brought from
 *  elsewhere usually lands. */
export const FILES_START = "~/Downloads";

/** The user's home, the other place a picker offers. */
export const FILES_HOME = "~";

/** The user's folders and the history's files in them; each edition binds its own. The picker
 *  is the views', drawn from these answers. */
export interface HistoryFiles {
  /** The folder a path names, `~` being the user's home; the home itself when it is missing. */
  folder(path: string): Promise<string>;
  /** One folder's entries, folders first; nothing when it cannot be read. */
  read(path: string): Promise<ShFolder | undefined>;
  /** Writes `text` to the file `name` in `folder`; gives the name written. */
  saveText(request: {
    readonly folder: string;
    readonly name: string;
    readonly text: string;
  }): Promise<{ readonly ok: true; readonly name: string } | FileRefusal>;
  /** Reads the text of the file at `path`. */
  openText(request: {
    readonly path: string;
  }): Promise<{ readonly ok: true; readonly text: string } | FileRefusal>;
}
