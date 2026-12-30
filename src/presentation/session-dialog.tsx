// What the dialogs that add, split, join and move sessions share: the frame with its two buttons,
// what the history answers to the change in view, and the making of it.
import { ShModal } from "@shelveslabs/ui";
import { type ReactNode, useState } from "react";
import { localDay, type Session, type SessionChange } from "../index";
import { DialogBody } from "./dialogs";
import { type Changed, type Changing, hoursText, type Refusal, revised } from "./session-change";
import { DialogActions } from "./session-edit";
import { dayText } from "./stats-text";

/** What a dialog over sessions is given: where it reads and writes, and its own close. */
export interface DialogProps extends Changing {
  readonly close: () => void;
}

/** A session's day and hours: `Sun, Dec 20, 3:02 PM to 4:27 PM`. */
export function sessionSpan(
  { start, end }: Pick<Session, "start" | "end">,
  { calendar, writing }: Pick<Changing, "calendar" | "writing">,
): string {
  const day = dayText(localDay(start, calendar), writing.tag, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return writing.t("stats.session.span", { day, hours: hoursText(start, end, writing) });
}

/** A refusal the making gave, kept only while the change is the one refused. */
interface Refused {
  readonly of: string;
  readonly reason: Refusal;
}

/**
 * What the history answers to the change in view, and its making: the dialog closes and the page
 * is told. A null change is one the dialog cannot ask yet.
 */
export function useChange(
  props: DialogProps,
  change: SessionChange | null,
  told: () => Omit<Changed, "revision">,
) {
  const [refused, setRefused] = useState<Refused>();
  const of = JSON.stringify(change);
  const asked = change ? props.engine.previewRevision(change) : null;
  const reason = refused?.of === of ? refused.reason : undefined;
  const answer = reason ? ({ ok: false, reason } as const) : asked;
  // A write that failed may be tried again as it is.
  const off = asked?.ok !== true || (reason !== undefined && reason !== "unsaved");
  const make = async () => {
    if (off || !change) return;
    const outcome = await revised(props.engine, change);
    if (!outcome.ok) return setRefused({ of, reason: outcome.reason });
    props.close();
    props.onChanged({ ...told(), revision: outcome.revision });
  };
  return { answer, off, act: () => void make() };
}

interface FrameProps {
  readonly title: string;
  readonly description?: string;
  /** The action's name, on its button and beside the key that runs it. */
  readonly label: string;
  readonly off: boolean;
  readonly onAct: () => void;
  readonly close: () => void;
  readonly cancel: string;
  /** A quiet line that closes the dialog's content. */
  readonly note?: string;
  readonly children: ReactNode;
}

/** A dialog with Cancel and one action, which takes the focus on its first stop. */
export function ChangeDialog(props: FrameProps) {
  const { label, close } = props;
  return (
    <ShModal
      title={props.title}
      description={props.description}
      onCancel={close}
      onConfirm={props.onAct}
      confirmHint={label}
      actions={
        <DialogActions
          label={label}
          cancel={props.cancel}
          off={props.off}
          onAct={props.onAct}
          onCancel={close}
        />
      }
    >
      <DialogBody note={props.note}>{props.children}</DialogBody>
    </ShModal>
  );
}
