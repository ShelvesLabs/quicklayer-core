// One dialog over the page at a time: on the client's modal stack where it has one, in place of
// the page otherwise. Either way it takes the focus as it opens.
import { openShModal, ShSection, useSh } from "@shelveslabs/ui";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import { useOpenFocusIn } from "./open-focus";

/** Draws a dialog that closes with the function given. */
export type Dialog = (close: () => void) => ReactElement;

/** What a page tells before a dialog covers it and after it is gone. */
interface Around {
  readonly onCover: () => void;
  readonly onUncover: () => void;
}

/** Opens dialogs, and holds the one drawn in place. */
export function useDialogs({ onCover, onUncover }: Around) {
  const place = useSh();
  const [held, setHeld] = useState<ReactElement | null>(null);
  const open = useRef(false);
  const close = () => {
    if (!open.current) return;
    open.current = false;
    onUncover();
    setHeld(null);
  };
  return {
    /** The dialog to draw in place of the page; null with none, or with one the client holds. */
    held,
    close,
    open(dialog: Dialog) {
      if (openShModal(place, dialog)) return;
      open.current = true;
      onCover();
      setHeld(dialog(close));
    },
  };
}

/** A dialog's content: its first stop takes the focus, and a note may close it. */
export function DialogBody(props: { children: ReactNode; note?: string }) {
  const { ui } = useSh();
  const body = useRef<HTMLDivElement>(null);
  useOpenFocusIn(body, ui);
  return (
    <div ref={body} className="ql-dialog">
      {props.children}
      {props.note ? <ShSection note={props.note} /> : null}
    </div>
  );
}
