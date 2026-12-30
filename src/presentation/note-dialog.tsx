// The dialog that writes the note of a game or of a session. A text over the limit says so and
// cannot be saved; one the history does not take keeps the dialog open.
import { ShBanner, ShModal, ShTextBox } from "@shelveslabs/ui";
import { useState } from "react";
import { MAX_NOTE_LENGTH, type Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";
import { DialogBody } from "./dialogs";
import { DialogActions } from "./session-edit";

type Translate = TranslateOf<PresentationKey>;

interface DialogProps {
  /** The game the note is on, or the game of the session it is on. */
  readonly name: string;
  /** The session the note is on, as a sentence says it; none for a game's note. */
  readonly session?: string;
  /** The note as it is; empty with none. */
  readonly text: string;
  /** Writes the note, an empty text removing it; false when the history does not take it. */
  readonly onSave: (text: string) => Promise<boolean>;
  readonly close: () => void;
  readonly t: Translate;
}

/** Why a note was not kept; nothing when it was. */
const whyNot = (saving: Promise<boolean>): Promise<PresentationKey | undefined> =>
  saving.then(
    (kept) => (kept ? undefined : "stats.note.refused-body"),
    () => "stats.note.unsaved-body",
  );

/** The text being written, whether it can be saved and the saving. */
function useNote({ text: kept, onSave, close }: DialogProps) {
  const [text, setText] = useState(kept);
  const [refused, setRefused] = useState<PresentationKey>();
  const written = text.trim();
  const over = written.length > MAX_NOTE_LENGTH;
  const save = async () => {
    if (over || written === kept) return;
    const why = await whyNot(onSave(written));
    if (!why) return close();
    setRefused(why);
  };
  const set = (next: string) => {
    setRefused(undefined);
    setText(next);
  };
  return { text, set, length: written.length, over, refused, same: written === kept, save };
}

type Draft = ReturnType<typeof useNote>;

/** Why the note cannot be saved, or that it was not; nothing while all is well. */
function NoteAnswer({ note, t }: { note: Draft; t: Translate }) {
  if (note.over)
    return (
      <ShBanner focusable state="danger" title={t("stats.note.too-long")}>
        {t("stats.note.too-long-body", { max: MAX_NOTE_LENGTH, length: note.length })}
      </ShBanner>
    );
  if (!note.refused) return null;
  return (
    <ShBanner focusable state="danger" title={t("stats.note.refused")}>
      {t(note.refused)}
    </ShBanner>
  );
}

/** What the note is on and how long it may be. */
function aboutText({ session, t }: DialogProps): string {
  if (!session) return t("stats.note.about", { max: MAX_NOTE_LENGTH });
  return t("stats.note.session-about", { session, max: MAX_NOTE_LENGTH });
}

/** The dialog that writes the note of a game or of a session. */
export function NoteDialog(props: DialogProps) {
  const { t, close } = props;
  const note = useNote(props);
  const save = () => void note.save();
  return (
    <ShModal
      title={t("stats.note.title", { name: props.name })}
      description={aboutText(props)}
      onCancel={close}
      onConfirm={save}
      confirmHint={t("stats.correct.save")}
      actions={
        <DialogActions
          label={t("stats.correct.save")}
          cancel={t("stats.correct.cancel")}
          off={note.over || note.same}
          onAct={save}
          onCancel={close}
        />
      }
    >
      <DialogBody note={t("stats.note.backup")}>
        <ShTextBox
          label={t("stats.note.label")}
          placeholder={t("stats.note.empty")}
          value={note.text}
          onChange={note.set}
        />
        <NoteAnswer note={note} t={t} />
      </DialogBody>
    </ShModal>
  );
}
