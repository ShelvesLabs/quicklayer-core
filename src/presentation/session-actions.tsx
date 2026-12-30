// What a closed session's menu offers besides its hours, and the opening of the dialog that adds
// a session.
import type { ShMenuAction } from "@shelveslabs/ui";
import type { Session } from "../index";
import type { Dialog } from "./dialogs";
import { AddSession, type AddSessionOf } from "./session-add";
import type { Changing } from "./session-change";
import { DeleteSession } from "./session-delete";
import { JoinSessions } from "./session-join";
import { type AccountsEngine, MoveSession } from "./session-move";
import { SplitSession } from "./session-split";

/** What the dialogs open with. */
export interface SessionDialogs {
  readonly changing: Changing;
  /** Opens a dialog over the page. */
  readonly open: (dialog: Dialog) => void;
  readonly accounts: AccountsEngine;
}

/** The entries that give a session another shape: in two, with another, of another game. */
export function shapeOptions(
  { changing, open, accounts }: SessionDialogs,
  session: Session,
): ShMenuAction[] {
  const { t } = changing.writing;
  const of = { ...changing, session };
  return [
    {
      id: "split",
      label: t("stats.split.title"),
      onSelect: () => open((close) => <SplitSession {...of} close={close} />),
      group: "shape",
    },
    {
      id: "join",
      label: t("stats.join.title"),
      onSelect: () => open((close) => <JoinSessions {...of} close={close} />),
      group: "shape",
    },
    {
      id: "move",
      label: t("stats.move.title"),
      onSelect: () => open((close) => <MoveSession {...of} accounts={accounts} close={close} />),
      group: "shape",
    },
  ];
}

/** The entry that deletes a session, after a question. */
export function deleteOption({ changing, open }: SessionDialogs, session: Session): ShMenuAction {
  return {
    id: "delete",
    label: changing.writing.t("stats.delete.action"),
    tone: "danger",
    onSelect: () =>
      open((close) => <DeleteSession {...changing} session={session} open={open} close={close} />),
    group: "delete",
  };
}

/** Opens the dialog that adds a session by hand. */
export function openAddSession({ changing, open }: SessionDialogs, of: AddSessionOf) {
  open((close) => <AddSession {...changing} {...of} close={close} />);
}
