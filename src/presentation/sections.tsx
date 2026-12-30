// Which of the panel's sections are open, kept per device: a choice of how the panel reads here,
// so it stays out of the history, its exports, the backups and any sync.
import {
  createShSectionMemory,
  type ShDeclaredField,
  ShKeptSection,
  type ShSectionMemory,
  type ShSettingsSnapshot,
} from "@shelveslabs/ui";
import type { ReactNode } from "react";
import type { KeyValue } from "../index";

/** The key the open sections are kept under. */
export const SECTIONS_KEY = "panel-sections";

/**
 * The open sections over a key-value of the device, read once as it is made; without one they
 * last until a restart. A change made before the read arrives wins over what was stored.
 *
 * @example
 * const sections = panelSections(deviceKeyValue, (error) => log.warn("sections", error));
 * <PanelContent sections={sections} … />
 */
export function panelSections(kv?: KeyValue, onError?: (error: unknown) => void): ShSectionMemory {
  return createShSectionMemory(kv, { key: SECTIONS_KEY, onError });
}

/** How many of these switches are away from their default, as a closed section's header counts
 *  them; nothing while none is. */
export function changedSwitches(
  fields: readonly ShDeclaredField[],
  values: ShSettingsSnapshot,
): string | undefined {
  const count = fields.filter(
    (field) => field.type === "toggle" && field.id in values && values[field.id] !== field.default,
  ).length;
  return count > 0 ? String(count) : undefined;
}

/** A section of the panel that folds: its header is one stop that A opens and closes, and B is
 *  left to the client. Closed, its rows are not drawn. */
export function Section(props: {
  readonly id: string;
  readonly title: string;
  readonly sections: ShSectionMemory;
  /** Open until the user closes it; closed when left out. */
  readonly initialOpen?: boolean;
  /** Short text beside the title while closed. */
  readonly summary?: string;
  /** Stops of their own at the end of the header, reached while closed too. */
  readonly after?: ReactNode;
  /** Small text after the rows. */
  readonly note?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <ShKeptSection
      id={props.id}
      memory={props.sections}
      variant="flat"
      title={props.title}
      count={props.summary}
      countOnlyClosed
      after={props.after}
      note={props.note}
      defaultOpen={props.initialOpen ?? false}
    >
      {props.children}
    </ShKeptSection>
  );
}
