// What the last change did, at the top of the sessions, with the undo that takes it back.
import { ShBanner } from "@shelveslabs/ui";
import type { Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";
import type { Changed } from "./session-change";

interface NoticeProps {
  readonly change: Changed;
  readonly onUndo: () => void;
  readonly t: TranslateOf<PresentationKey>;
}

/** The notice of a change; one that can be taken back offers "Undo". */
export function ChangeNotice({ change, onUndo, t }: NoticeProps) {
  return (
    <div className="ql-change">
      <ShBanner
        focusable
        state={change.failed ? "danger" : "ok"}
        title={change.title}
        action={
          change.revision ? { label: t("stats.changed.undo"), onActivate: onUndo } : undefined
        }
      >
        {change.body}
      </ShBanner>
    </div>
  );
}
