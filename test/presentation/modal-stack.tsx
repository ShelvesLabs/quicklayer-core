import type { HostUiPort } from "@shelveslabs/ui";
import { createRef, type ReactElement, type ReactNode, useEffect } from "react";
import { mount } from "./render";

/** A client's modal stack, which holds the dialogs opened until a test shows the last. As the
 *  client does, the frame puts the focus on the first stop of the dialog it has just drawn. */
export function modalStack() {
  const opened: ReactElement[] = [];
  const frame = createRef<HTMLDivElement>();
  const DialogFrame = ({ children }: { children?: ReactNode }) => {
    useEffect(() => frame.current?.querySelector<HTMLElement>("[tabindex]")?.focus(), []);
    return (
      <div ref={frame} className="frame">
        {children}
      </div>
    );
  };
  const open = (dialog: unknown) => void opened.push(dialog as ReactElement);
  const ui: HostUiPort = { dialogs: { open, DialogFrame } };
  return { ui, count: () => opened.length, show: () => mount(opened.at(-1)) };
}
