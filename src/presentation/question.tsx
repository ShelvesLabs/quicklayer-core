// The question asked before sessions are deleted. The focus opens on the button that deletes
// nothing, on the client's modal stack or in the page.
import { focusElement, ShButton, ShModal, useSh } from "@shelveslabs/ui";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { systemScheduler } from "../index";
import { STOP, useOpenFocus } from "./open-focus";

/** The focus on the button that deletes nothing, as the question opens. A client puts it on a
 *  dialog's first stop once the dialog is drawn, so it is asked again after that. */
function useFocusOnKeep(inside: RefObject<Element | null>) {
  const { ui } = useSh();
  const actions = () => [
    ...(inside.current?.closest(".sh-modal")?.querySelectorAll(`.sh-modal__actions ${STOP}`) ?? []),
  ];
  useOpenFocus(actions, actions, ui);
  useEffect(() => {
    const timer = systemScheduler.setTimeout(() => focusElement(ui, actions()[0]), 0);
    return () => systemScheduler.clearTimeout(timer);
  }, []);
}

function KeepFirst() {
  const at = useRef<HTMLSpanElement>(null);
  useFocusOnKeep(at);
  return <span ref={at} hidden />;
}

interface QuestionProps {
  readonly title: string;
  readonly description: string;
  /** The button that deletes. */
  readonly label: string;
  readonly off?: boolean;
  readonly onDelete: () => void;
  /** The button that deletes nothing. */
  readonly keep: string;
  readonly close: () => void;
  readonly children?: ReactNode;
}

/** A question whose first button, the one B stands for, deletes nothing. */
export function Question(props: QuestionProps) {
  const confirm = () => {
    if (props.off) return;
    props.close();
    props.onDelete();
  };
  return (
    <ShModal
      title={props.title}
      description={props.description}
      onCancel={props.close}
      actions={
        <>
          <KeepFirst />
          <ShButton shape="wide" onActivate={props.close}>
            {props.keep}
          </ShButton>
          <ShButton shape="wide" variant="danger" disabled={props.off} onActivate={confirm}>
            {props.label}
          </ShButton>
        </>
      }
    >
      {props.children}
    </ShModal>
  );
}
