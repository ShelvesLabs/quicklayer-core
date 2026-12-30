// What an import tells the user of a program's file before it is confirmed.
import type { ImportNote, NoteCode } from "../index";
import type { PresentationKey } from "./catalogs";
import type { ImportNames } from "./import-names";
import type { Known } from "./import-parts";
import type { CheckStep } from "./import-step";
import { zoneText } from "./import-text";
import { timePlayedText, type Writing } from "./stats-text";

type Noted = ImportNames["noted"];

/** The names a line tells before it only counts them. */
const NAMES = 5;

type Titled = Exclude<NoteCode, "no-account">;

const TITLES: Readonly<Record<Titled, PresentationKey>> = {
  "other-account": "import.know.other-account",
  "account-unseen": "import.know.account-unseen",
  "local-time": "import.know.local-time",
  groups: "import.know.groups",
  rules: "import.know.rules",
  finished: "import.know.finished",
  "hidden-there": "import.know.hidden-there",
  "gone-there": "import.know.gone-there",
  "older-file": "import.know.older-file",
};

/** The notes with a sentence under the title; the others tell the games' names there. */
const BODIES: Readonly<Partial<Record<NoteCode, PresentationKey>>> = {
  "other-account": "import.know.other-account-body",
  "account-unseen": "import.know.account-unseen-body",
  "local-time": "import.know.local-time-body",
  "gone-there": "import.know.gone-there-body",
  "older-file": "import.know.older-file-body",
};

function namesText(
  { code, names = [], count }: ImportNote,
  { t, tag }: Writing,
  noted: Noted,
): string {
  const some = names.slice(0, NAMES).map(noted);
  if (names.length <= NAMES) return new Intl.ListFormat(tag).format(some);
  // What is gone is counted in sessions; every other note with names counts its games.
  const more = (code === "gone-there" ? names.length : count) - some.length;
  return t("import.know.names", { names: some.join(", "), more });
}

const isTold = (note: ImportNote): note is ImportNote & { readonly code: Titled } =>
  note.code !== "no-account";

/** What is gone from the file is a worry only while something goes in. */
const bodyOf = ({ code }: ImportNote, added: number) =>
  code === "gone-there" && added === 0 ? "import.know.gone-there-kept" : BODIES[code];

/** Told where the user looks first: play edited in its program may be among what goes in. */
const FIRST: readonly NoteCode[] = ["gone-there"];

/** The notes to look at before anything else. */
export const firstOf = (step: CheckStep, writing: Writing, noted: Noted) =>
  told(step, writing, noted, ({ code }) => FIRST.includes(code));

/** The other notes of a check, but the one that asks for the account: a choice of its own does. */
export const knownOf = (step: CheckStep, writing: Writing, noted: Noted) =>
  told(step, writing, noted, ({ code }) => !FIRST.includes(code));

function told(
  { check, play }: CheckStep,
  writing: Writing,
  noted: Noted,
  isWanted: (note: ImportNote) => boolean,
): Known[] {
  const { t } = writing;
  return check.notes
    .filter(isTold)
    .filter(isWanted)
    .map((note) => {
      const args = {
        count: note.count,
        name: play.importer.name,
        zone: note.timeZone ? zoneText(note.timeZone, writing.tag) : "",
        time: timePlayedText(note.activeMs ?? 0, t),
        names: namesText(note, writing, noted),
      };
      const body = bodyOf(note, check.sessions.added);
      return {
        id: note.code,
        title: t(TITLES[note.code], args),
        body: body ? t(body, args) : args.names,
      };
    });
}
