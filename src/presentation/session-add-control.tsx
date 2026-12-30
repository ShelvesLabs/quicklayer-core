// The button that adds a session by hand, at the head of a list of sessions.
import { ShButton } from "@shelveslabs/ui";
import type { Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";

/** The button for the header of a section of sessions; none without the action. */
export function addSessionControl(
  onAdd: (() => void) | undefined,
  t: TranslateOf<PresentationKey>,
) {
  return onAdd ? <ShButton onActivate={onAdd}>{t("stats.add.button")}</ShButton> : undefined;
}
