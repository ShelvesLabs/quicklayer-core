import type { ShFolder } from "@shelveslabs/ui/file-picker";

/** A refused file request. */
export interface FileRefusal {
  /** Always false. */
  readonly ok: false;
  /** Why it was refused, in the edition's words; `cancelled` when the user closed a host's
   *  picker. */
  readonly reason: string;
  /** A readable reason, shown under the file actions. */
  readonly message: string;
}

/** Where the pickers start: the downloads folder of the user's home, where a file brought from
 *  elsewhere usually lands. */
export const FILES_START = "~/Downloads";

/** The user's home, the other place a picker offers. */
export const FILES_HOME = "~";

/** The user's folders and the history's files in them; the picker is the views', drawn from
 *  these answers. */
export interface FolderFiles {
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

/** Files at a place the user picks in the host's own picker: the views never see a folder. */
export interface PickedFiles {
  /** Asks where to save `text`, starting from `suggestedName`, and writes it; gives the name. */
  saveText(request: {
    readonly suggestedName: string;
    readonly text: string;
  }): Promise<{ readonly ok: true; readonly name: string } | FileRefusal>;
  /** Asks for a file with one of the `accept` endings and gives its text. */
  openText(request: {
    readonly accept: readonly string[];
  }): Promise<{ readonly ok: true; readonly text: string } | FileRefusal>;
}

/** The history's files as the edition binds them: its folders, drawn in the views' picker, or
 *  the host's own picker. */
export type HistoryFiles = FolderFiles | PickedFiles;

/** Whether the edition lists its folders for the views' picker. */
export const listsFolders = (files: HistoryFiles): files is FolderFiles => "read" in files;
