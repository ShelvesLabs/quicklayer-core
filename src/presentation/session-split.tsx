// One session cut in two at a time of the user's choice. The history does not say when in a
// session its time was played, so each part gets its share of it.
import { ShSliderRow, ShTileGrid } from "@shelveslabs/ui";
import { ShMetric } from "@shelveslabs/ui/charts";
import { useState } from "react";
import { MINUTE, type Session } from "../index";
import { sessionLine } from "./session-change";
import { ChangeDialog, type DialogProps, sessionSpan, useChange } from "./session-dialog";
import { ChangeAnswer } from "./session-edit";
import { joined, timePlayedText, timeText } from "./stats-text";

interface SplitProps extends DialogProps {
  readonly session: Session;
}

/** The time played each part gets: its share of the hours, the two adding up to the whole. */
function shares({ start, end, activeMs }: Session, cut: number): readonly [number, number] {
  const first = Math.round((activeMs * (cut - start)) / (end - start));
  return [first, activeMs - first];
}

/** The dialog that splits a closed session in two. */
export function SplitSession(props: SplitProps) {
  const { session, writing } = props;
  const { t, tag } = writing;
  const minutes = Math.floor((session.end - session.start) / MINUTE);
  const [at, setAt] = useState(Math.max(1, Math.round(minutes / 2)));
  const cut = session.start + at * MINUTE;
  const [first, second] = shares(session, cut);
  const time = (from: number) => timeText(from, tag);
  const made = useChange(props, { kind: "split", session: session.id, cut }, () => ({
    title: t("stats.changed.split"),
    body: sessionLine(session, writing),
  }));
  return (
    <ChangeDialog
      title={t("stats.split.title")}
      description={joined([props.named(session), sessionSpan(session, props)], t)}
      label={t("stats.split.confirm")}
      cancel={t("stats.correct.cancel")}
      off={made.off}
      onAct={made.act}
      close={props.close}
      note={t("stats.split.note", { duration: timePlayedText(session.activeMs, t) })}
    >
      <ShSliderRow
        label={t("stats.split.at")}
        value={at}
        min={1}
        max={Math.max(1, minutes - 1)}
        step={1}
        onChange={setAt}
        formatValue={(value) => time(session.start + value * MINUTE)}
        minLabel={time(session.start)}
        maxLabel={time(session.end)}
      />
      <ShTileGrid fill>
        <ShMetric
          label={t("stats.split.first")}
          value={timePlayedText(first, t)}
          detail={`${time(session.start)} – ${time(cut)}`}
        />
        <ShMetric
          label={t("stats.split.second")}
          value={timePlayedText(second, t)}
          detail={`${time(cut)} – ${time(session.end)}`}
        />
      </ShTileGrid>
      <ChangeAnswer changing={props} answer={made.answer} />
    </ChangeDialog>
  );
}
