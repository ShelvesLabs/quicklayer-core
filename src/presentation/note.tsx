// The note the user writes on a game or on a session, as the page shows it: the row of a game's,
// and the lines a session's adds to its row.
import { ShNavRow, ShNote, ShSection } from "@shelveslabs/ui";
import type { ReactNode } from "react";
import type { NotesView, Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";

type Translate = TranslateOf<PresentationKey>;

/** The note a game has for an account, or for none. */
export const gameNote = (notes: NotesView | undefined, appId: number, account?: string) =>
  notes?.games.find((note) => note.appId === appId && note.account === account);

/** What is written on a session, when something is. */
export const sessionNote = (notes: NotesView | undefined, session: string) =>
  notes?.sessions.find((note) => note.session === session)?.text;

/** A session row's facts, over the session's note when it has one. */
export function withNote(facts: string, note?: string): ReactNode {
  if (!note) return facts;
  // The note follows the text it sits in, so the break keeps it off the facts' line.
  return (
    <>
      {facts}
      <br />
      <ShNote inline lines={2}>
        {note}
      </ShNote>
    </>
  );
}

const writtenOn = (at: number, tag: string) =>
  new Intl.DateTimeFormat(tag, { day: "numeric", month: "short" }).format(at);

interface RowProps {
  /** The game's note; none invites to write one. */
  readonly note?: { readonly text: string; readonly at: number };
  readonly onOpen: () => void;
  readonly tag: string;
  readonly t: Translate;
}

/** A game's note with the day it was written; it opens the dialog that writes it. */
export function NoteRow({ note, onOpen, tag, t }: RowProps) {
  return (
    <ShSection>
      <ShNavRow
        label={t("stats.note.label")}
        description={note?.text ?? t("stats.note.empty")}
        meta={note && writtenOn(note.at, tag)}
        onActivate={onOpen}
      />
    </ShSection>
  );
}
