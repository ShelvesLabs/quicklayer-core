// One part of the history's data: its title, what it is for and its actions.
import { ShInfoCard, ShNote } from "@shelveslabs/ui";
import type { ReactNode } from "react";

/** A framed part of the history's data, under its title and a line that says what it is. */
export function DataCard(props: {
  readonly title: string;
  readonly text: string;
  readonly children: ReactNode;
}) {
  return (
    <ShInfoCard title={props.title}>
      <ShNote kind="hint">{props.text}</ShNote>
      {props.children}
    </ShInfoCard>
  );
}
