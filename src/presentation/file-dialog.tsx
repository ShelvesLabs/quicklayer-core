// The picker the history's file and the backup open: the UI library's file picker over the
// edition's folders, on the host's modal stack, or in place when the host has none; or the host's
// own picker, where the edition binds that one.
import {
  openShModal,
  type ShContextValue,
  ShModal,
  type ShDialogHandle,
  ShStatusLine,
  useSh,
} from "@shelveslabs/ui";
import {
  ShFilePicker,
  type ShFilePickerTexts,
  type ShFilePlace,
  useShFolderListing,
} from "@shelveslabs/ui/file-picker";
import { type ReactElement, useState } from "react";
import type { Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";
import {
  FILES_HOME,
  FILES_START,
  type FileRefusal,
  type FolderFiles,
  type HistoryFiles,
  listsFolders,
  type PickedFiles,
} from "./files";

type Translate = TranslateOf<PresentationKey>;

/** Where a save goes: the folder on show and the name confirmed. */
export interface SaveTarget {
  readonly folder: string;
  readonly name: string;
}

interface DialogProps {
  files: FolderFiles;
  places: Places;
  t: Translate;
  mode: "open" | "save";
  /** The endings of the files to pick; a save takes the first. */
  endings: readonly string[];
  name?: string;
  onChoose?: (path: string) => void;
  onSave?: (target: SaveTarget) => void;
  onCancel: () => void;
}

const SAVED_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,127}$/;

function nameError(name: string, ending: string, t: Translate): string | undefined {
  const trimmed = name.trim();
  if (SAVED_NAME.test(trimmed) && trimmed.toLowerCase().endsWith(ending)) return undefined;
  return t("files.picker.name-refused", { ending });
}

function pickerTexts(t: Translate): ShFilePickerTexts {
  return {
    places: t("files.picker.places"),
    up: t("files.picker.up"),
    loading: t("files.picker.loading"),
    empty: t("files.picker.empty"),
    failed: t("files.picker.failed"),
    truncated: t("files.picker.truncated"),
    name: t("files.picker.name"),
    choose: t("files.picker.choose"),
    cancel: t("files.picker.cancel"),
    replace: (name) => t("files.picker.replace", { name }),
    replaceConfirm: t("files.picker.replace-confirm"),
  };
}

/** The home and the downloads folder as the edition names them, read before the picker opens. */
interface Places {
  readonly home: string;
  readonly downloads: string;
}

const named = (files: FolderFiles, path: string) => files.folder(path).catch(() => path);

async function placesOf(files: FolderFiles): Promise<Places> {
  const [home, downloads] = await Promise.all([
    named(files, FILES_HOME),
    named(files, FILES_START),
  ]);
  return { home, downloads };
}

// Without a downloads folder the edition names the home for both, offered once.
function placeList(places: Places, t: Translate): ShFilePlace[] {
  const home = { path: places.home, label: t("files.picker.home") };
  if (places.downloads === places.home) return [home];
  return [home, { path: places.downloads, label: t("files.picker.downloads") }];
}

function FileDialog(p: DialogProps) {
  const { files, t } = p;
  const [failed, setFailed] = useState(false);
  const [name, setName] = useState(p.name ?? "");
  const listing = useShFolderListing(
    p.places.downloads,
    (path) => files.read(path),
    () => setFailed(true),
  );
  const open = (path: string) => {
    setFailed(false);
    listing.onOpen(path);
  };
  return (
    <ShModal
      title={t(p.mode === "save" ? "files.picker.save" : "files.picker.open")}
      onCancel={p.onCancel}
    >
      {failed ? <ShStatusLine state="warning" label={t("files.picker.failed")} /> : null}
      <ShFilePicker
        mode={p.mode}
        {...listing}
        onOpen={open}
        places={placeList(p.places, t)}
        accept={p.endings}
        name={name}
        onNameChange={setName}
        nameError={nameError(name, p.endings[0], t)}
        onChoose={p.onChoose}
        onSave={(saved) => p.onSave?.({ folder: listing.path, name: saved })}
        onCancel={p.onCancel}
        texts={pickerTexts(t)}
      />
    </ShModal>
  );
}

/** A file picked and not read by the views: its path, or its text where the host's own picker
 *  shows no path. Null when the picker closed. */
export type Picked =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: true; readonly text: string }
  | FileRefusal
  | null;

type Draw<T> = (places: Places, done: (value: T | null) => void) => ReactElement;

/** The outcome of a save, to show under the file actions. */
export interface FileLine {
  readonly ok: boolean;
  readonly text: string;
}

type Placed = (picker: ReactElement | null) => void;

/** The views' picker over the edition's folders, on the host's modal stack or in place. */
function folderDialog(files: FolderFiles, t: Translate, place: ShContextValue, setInline: Placed) {
  const ask = async <T,>(draw: Draw<T>) => {
    const places = await placesOf(files);
    return new Promise<T | null>((resolve) => {
      let handle: ShDialogHandle | null = null;
      const answer = (value: T | null) => {
        if (handle) handle.close();
        else setInline(null);
        resolve(value);
      };
      handle = openShModal(place, draw(places, answer));
      if (!handle) setInline(draw(places, answer));
    });
  };
  const shared = { files, t };
  const saveFile = (name: string, ending: string) =>
    ask<SaveTarget>((places, done) => (
      <FileDialog
        {...shared}
        places={places}
        mode="save"
        endings={[ending]}
        name={name}
        onSave={done}
        onCancel={() => done(null)}
      />
    ));
  const openFile = (endings: readonly string[]) =>
    ask<string>((places, done) => (
      <FileDialog
        {...shared}
        places={places}
        mode="open"
        endings={endings}
        onChoose={done}
        onCancel={() => done(null)}
      />
    ));
  const save = async (file: { name: string; text: string }, ending: string) => {
    const target = await saveFile(file.name, ending);
    if (!target) return null;
    return savedLine(await files.saveText({ ...target, text: file.text }), t);
  };
  const open = async (ending: string) => {
    const path = await openFile([ending]);
    return path === null ? null : files.openText({ path });
  };
  const pick = async (endings: readonly string[]): Promise<Picked> => {
    const path = await openFile(endings);
    return path === null ? null : { ok: true, path };
  };
  return { save, open, pick };
}

function savedLine(
  answer: { readonly ok: true; readonly name: string } | FileRefusal,
  t: Translate,
): FileLine {
  if (answer.ok) return { ok: true, text: t("panel.export.saved", { name: answer.name }) };
  return { ok: false, text: answer.message };
}

// A closed picker is the user's answer, not a failure.
const closed = (answer: { readonly ok: boolean; readonly reason?: string }) =>
  !answer.ok && answer.reason === "cancelled";

/** The host's own picker. Each request leaves in the press's own turn, as a host may open its
 *  picker only right after the user's input. */
function hostDialog(files: PickedFiles, t: Translate) {
  const save = async (file: { name: string; text: string }, _ending: string) => {
    const answer = await files.saveText({ suggestedName: file.name, text: file.text });
    return closed(answer) ? null : savedLine(answer, t);
  };
  const open = async (ending: string) => {
    const answer = await files.openText({ accept: [ending] });
    return closed(answer) ? null : answer;
  };
  const pick = async (endings: readonly string[]): Promise<Picked> => {
    const answer = await files.openText({ accept: endings });
    return closed(answer) ? null : answer;
  };
  return { save, open, pick };
}

/** Saves a file where the user picks, reads the one they pick, or only tells which it is (`pick`);
 *  each answers null when the picker closed. `inline` is the views' picker to draw in place when the host has no modal
 *  stack; it is never drawn where the host picks the file itself. */
export function useFileDialog(files: HistoryFiles, t: Translate) {
  const place = useSh();
  const [inline, setInline] = useState<ReactElement | null>(null);
  if (!listsFolders(files)) return { ...hostDialog(files, t), inline: null };
  return { ...folderDialog(files, t, place, setInline), inline };
}
