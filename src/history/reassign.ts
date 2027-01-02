// One account's play under another name: each edition names the same account by an id of its own.
import type { ExportFile } from "./import";
import type { NoteRecord } from "./notes";
import type { Revision } from "./revisions";

type Owned = { readonly account?: string | null };

/** Records with one account's in the name of another, or of none. */
export function reassigned<T extends Owned>(
  items: readonly T[],
  from: string,
  to: string | undefined,
): T[] {
  return items.map((item) => {
    if (item.account !== from) return item;
    const { account: _from, ...rest } = item;
    return (to === undefined ? rest : { ...rest, account: to }) as T;
  });
}

/** The revisions with one account's play in the name of another, or of none. */
export const revisionsReassigned = (
  revisions: readonly Revision[],
  from: string,
  to: string | undefined,
): Revision[] =>
  revisions.map((r) => ("account" in r ? (reassigned([r], from, to)[0] as Revision) : r));

/** The states and notes with one account's in the name of another, or of none. */
export const notesReassigned = (
  notes: readonly NoteRecord[],
  from: string,
  to: string | undefined,
): NoteRecord[] =>
  notes.map((n) => (n.kind === "session-note" ? n : (reassigned([n], from, to)[0] as NoteRecord)));

/** A file with one account's records in the name of another, or of none. */
export function fileReassigned<T extends ExportFile>(
  file: T,
  from: string,
  to: string | undefined,
): T {
  const sessions = reassigned(
    file.sessions.map(({ session }) => session),
    from,
    to,
  );
  return {
    ...file,
    sessions: file.sessions.map((entry, i) => ({ ...entry, session: sessions[i] })),
    daily: reassigned(file.daily, from, to),
    ...(file.revisions && { revisions: revisionsReassigned(file.revisions, from, to) }),
    ...(file.earlier && { earlier: reassigned(file.earlier, from, to) }),
    ...(file.notes && { notes: notesReassigned(file.notes, from, to) }),
  };
}
