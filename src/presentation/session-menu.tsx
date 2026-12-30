// A closed session's row: A opens its hours, and Y or the button at its end opens what else can be
// done to it.
import {
  type ShMenuAction,
  ShFocusable,
  ShIcon,
  ShNavRow,
  type ShNavRowProps,
  useShActionMenu,
} from "@shelveslabs/ui";
import type { Session, Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";

/** What can be done to a session, in the menu's order. */
export type SessionOptions = (session: Session) => readonly ShMenuAction[];

interface SessionRowProps extends Omit<ShNavRowProps, "after" | "onOptions" | "optionsLabel"> {
  /** The session's menu; none draws the row alone. */
  readonly actions?: readonly ShMenuAction[];
  /** What the menu is of: the session, as its row names it. */
  readonly menuTitle: string;
  readonly t: TranslateOf<PresentationKey>;
}

const NONE: readonly ShMenuAction[] = [];

/** The row of a session with its menu, which Y opens from the row too. */
export function SessionRow({ actions = NONE, menuTitle, t, ...row }: SessionRowProps) {
  const menu = useShActionMenu({ actions, menuTitle });
  if (actions.length === 0) return <ShNavRow {...row} />;
  const label = t("stats.session.more");
  return (
    <ShNavRow
      {...row}
      optionsLabel={t("stats.session.options")}
      onOptions={menu.open}
      after={
        <span className="sh-dropdown">
          <ShFocusable
            as="button"
            className="sh-circle-btn"
            aria-label={label}
            title={label}
            aria-haspopup="menu"
            aria-expanded={menu.expanded}
            onActivate={menu.open}
            elementRef={menu.triggerRef}
            {...menu.triggerProps}
          >
            <ShIcon name="more" />
          </ShFocusable>
          {menu.list}
        </span>
      }
    />
  );
}
