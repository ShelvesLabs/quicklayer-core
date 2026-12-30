// The dialogs over a page, opened through the UI library's `useShDialogs`: each takes the focus as
// it opens.
import { ShSection, useSh } from "@shelveslabs/ui";
import { type ReactElement, type ReactNode, useRef } from "react";
import { useOpenFocusIn } from "./open-focus";

/** Draws a dialog that closes with the function given. */
export type Dialog = (close: () => void) => ReactElement;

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
