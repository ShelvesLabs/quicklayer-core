/** A refused file request; `cancelled` is the user closing the picker. */
export interface FileRefusal {
  readonly ok: false;
  readonly reason: string;
  /** A readable reason, shown under the file actions. */
  readonly message: string;
}

/** Saving and opening the history's file where the user picks; each edition binds its own. */
export interface HistoryFiles {
  saveText(request: {
    readonly suggestedName: string;
    readonly text: string;
  }): Promise<{ readonly ok: true; readonly name: string } | FileRefusal>;
  openText(request: {
    readonly accept: readonly string[];
  }): Promise<{ readonly ok: true; readonly text: string } | FileRefusal>;
}
