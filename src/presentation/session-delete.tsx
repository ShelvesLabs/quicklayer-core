// Takes a session out of every total, after a question: left out, which an undo brings back, or
// for good, which only a restore point does.
import { ShToggleRow } from "@shelveslabs/ui";
import { useState } from "react";
import type { Session } from "../index";
import type { Dialog } from "./dialogs";
import { Question } from "./question";
import { type Changing, refusalText, revised, sessionLine } from "./session-change";
import type { DialogProps } from "./session-dialog";
import { ChangeAnswer } from "./session-edit";

interface DeleteProps extends DialogProps {
  readonly session: Session;
  /** Opens the question asked when no restore point could be saved. */
  readonly open: (dialog: Dialog) => void;
}

/** The session as a question names it: its game, when it started and its time. */
const asked = ({ session, named, writing }: Pick<DeleteProps, "session" | "named" | "writing">) =>
  `${named(session)}, ${sessionLine(session, writing)}`;

/** Whether a split made the session: a part cannot go for good and leave the rest. */
function isPart({ revised = [] }: Session, { history }: Changing): boolean {
  const splits = history.revised?.revisions.filter(({ kind }) => kind === "split") ?? [];
  return splits.some(({ id }) => revised.includes(id));
}

async function exclude(props: DeleteProps) {
  const { session, writing } = props;
  const outcome = await revised(props.engine, { kind: "exclude", sessions: [session.id] });
  if (!outcome.ok) return props.onChanged({ ...refusalText(outcome.reason, props), failed: true });
  const about = sessionLine(session, writing);
  props.onChanged({
    title: writing.t("stats.changed.deleted"),
    body: writing.t("stats.changed.deleted-body", { session: about }),
    about,
    revision: outcome.revision,
  });
}

/** Says that a part of a split session did not go. For any other, all that is known is that the
 *  deletion was not saved: a write cut short may still end when the history opens again. */
function tellKept(props: DeleteProps) {
  const { t } = props.writing;
  const [title, body] = isPart(props.session, props)
    ? ([t("stats.delete.failed"), t("stats.delete.failed-part")] as const)
    : ([t("stats.delete.unsaved"), t("stats.delete.unsaved-body")] as const);
  props.onChanged({ title, body, failed: true });
}

/** Deletes for good. Without a restore point it stops and asks, once, whether to go on. */
async function removeForGood(props: DeleteProps, anyway = false) {
  const { session, writing } = props;
  const choice = anyway ? { withoutRestorePoint: true } : undefined;
  const gone = await props.engine.removeForGood([session.id], choice).catch(() => null);
  if (gone === null) return tellKept(props);
  if (gone) {
    return props.onChanged({
      title: writing.t("stats.changed.deleted-for-good"),
      body: sessionLine(session, writing),
    });
  }
  if (anyway || isPart(session, props)) return tellKept(props);
  props.open((close) => <DeleteAnyway {...props} close={close} />);
}

/** The question asked when deleting for good found no room for a restore point. */
function DeleteAnyway(props: DeleteProps) {
  const { t } = props.writing;
  return (
    <Question
      title={t("stats.refusal.no-restore-point")}
      description={t("stats.delete.anyway-body", { session: asked(props) })}
      label={t("stats.delete.anyway")}
      onDelete={() => void removeForGood(props, true)}
      keep={t("stats.delete.keep")}
      close={props.close}
    />
  );
}

/** The question before a session is deleted, with the choice to delete it for good. */
export function DeleteSession(props: DeleteProps) {
  const { t } = props.writing;
  const [forGood, setForGood] = useState(false);
  const answer = props.engine.previewRevision({ kind: "exclude", sessions: [props.session.id] });
  return (
    <Question
      title={t("stats.delete.title")}
      description={t(forGood ? "stats.delete.body-for-good" : "stats.delete.body", {
        session: asked(props),
        count: props.retentionDays,
      })}
      label={t("stats.delete.action")}
      off={answer?.ok !== true}
      onDelete={() => void (forGood ? removeForGood(props) : exclude(props))}
      keep={t("stats.delete.keep")}
      close={props.close}
    >
      <ShToggleRow
        label={t("stats.delete.for-good")}
        description={t("stats.delete.for-good-note")}
        checked={forGood}
        onChange={setForGood}
      />
      {answer?.ok ? null : <ChangeAnswer changing={props} answer={answer} />}
    </Question>
  );
}
