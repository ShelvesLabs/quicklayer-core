import type { ShFolder } from "@shelveslabs/ui/file-picker";
import type { FolderFiles, PickedFiles } from "../../src/presentation/index";

const HOME = "/home/deck";
const DOWNLOADS = `${HOME}/Downloads`;

/** A home whose downloads folder keeps what is saved there, beside a folder that cannot be read. */
export function folderDisk(seed: Record<string, string> = {}) {
  const asked: string[] = [];
  const kept = new Map(Object.entries(seed).map(([name, text]) => [`${DOWNLOADS}/${name}`, text]));
  const named = (path: string) => path.replace(/^~/, HOME);
  const downloads = (): ShFolder => ({
    path: DOWNLOADS,
    parent: HOME,
    entries: [...kept.keys()].map((path) => ({
      name: path.slice(DOWNLOADS.length + 1),
      path,
      folder: false,
    })),
  });
  const home = (): ShFolder => ({
    path: HOME,
    parent: "/home",
    entries: [
      { name: "Downloads", path: DOWNLOADS, folder: true },
      { name: "Locked", path: `${HOME}/Locked`, folder: true },
    ],
  });
  const folders: Record<string, () => ShFolder> = { [HOME]: home, [DOWNLOADS]: downloads };
  const files: FolderFiles = {
    folder: async (path) => named(path),
    read: async (path) => folders[named(path)]?.(),
    async saveText({ folder, name, text }) {
      asked.push(`save ${name} in ${folder}`);
      kept.set(`${folder}/${name}`, text);
      return { ok: true, name };
    },
    async openText({ path }) {
      asked.push(`open ${path}`);
      const text = kept.get(path);
      if (text === undefined)
        return { ok: false, reason: "missing", message: "That file is gone." };
      return { ok: true, text };
    },
  };
  return { files, asked };
}

/** A host that picks the files itself: it saves under the name suggested and opens `picked`, or
 *  answers that the user closed its picker while `closing`. */
export function hostDisk(picked = "") {
  const asked: string[] = [];
  const kept = new Map<string, string>();
  let closing = false;
  const cancelled = { ok: false, reason: "cancelled", message: "Closed" } as const;
  const files: PickedFiles = {
    async saveText({ suggestedName, text }) {
      asked.push(`save ${suggestedName}`);
      if (closing) return cancelled;
      kept.set(suggestedName, text);
      return { ok: true, name: suggestedName };
    },
    async openText({ accept }) {
      asked.push(`open ${accept.join(" ")}`);
      if (closing) return cancelled;
      const text = kept.get(picked);
      return text === undefined
        ? { ok: false, reason: "failed", message: "That file is gone." }
        : { ok: true, text };
    },
  };
  const close = (next: boolean) => {
    closing = next;
  };
  return { files, asked, kept, close };
}

/** The row of the folder on show with this name. */
export const rowNamed = (c: HTMLElement, name: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-row")].find(
    (row) => row.querySelector(".sh-row__label")?.textContent === name,
  );
