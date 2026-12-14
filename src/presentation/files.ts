/** A refused file request; `cancelled` is the user closing the picker. */
export interface FileRefusal {
  /** Always false. */
  readonly ok: false;
  /** Why it was refused; `cancelled` when the user closed the picker. */
  readonly reason: string;
  /** A readable reason, shown under the file actions. */
  readonly message: string;
}

/** Saving and opening the history's file where the user picks; each edition binds its own. */
export interface HistoryFiles {
  /** Asks where to save `text` and writes it; gives the file's name. */
  saveText(request: {
    readonly suggestedName: string;
    readonly text: string;
  }): Promise<{ readonly ok: true; readonly name: string } | FileRefusal>;
  /** Asks for a file of one of the `accept` types and gives its text. */
  openText(request: {
    readonly accept: readonly string[];
  }): Promise<{ readonly ok: true; readonly text: string } | FileRefusal>;
}
