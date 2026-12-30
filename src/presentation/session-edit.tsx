// A session's day, start, end and time played, set by hand beside what was observed. A change the
// history refuses says why and cannot be saved; one that crosses another game only warns.
import { ShBanner, ShButton, ShModal, ShTimeField } from "@shelveslabs/ui";
import { ShDurationField } from "@shelveslabs/ui/inputs";
import { ShDateRow } from "@shelveslabs/ui/pickers";
import { useState } from "react";
import {
  type Calendar,
  DAY,
  localDay,
  type RevisionPreview,
  SECOND,
  type Session,
  type SessionChange,
} from "../index";
import { DialogBody } from "./dialogs";
import {
  type Changing,
  crossingGames,
  hoursText,
  isAdded,
  observedOf,
  type Refusal,
  refusalText,
  revised,
  sessionInTheWay,
  sessionLine,
} from "./session-change";
import {
  clockMinute,
  endingAt,
  isMoved,
  onDay,
  openedAt,
  type SessionTimes,
  startingAt,
  wholeSeconds,
} from "./session-times";
import { dayText, joined, timePlayedText, type Writing } from "./stats-text";

const dateOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const dayOf = (date: string) => Date.parse(date) / DAY;

const usesTwelveHours = (tag: string) =>
  new Intl.DateTimeFormat(tag, { hour: "numeric" }).resolvedOptions().hour12 === true;

interface FieldsProps {
  readonly times: SessionTimes;
  readonly onChange: (times: SessionTimes) => void;
  readonly calendar: Calendar;
  readonly writing: Writing;
  /** The earliest day a session may be on. */
  readonly first: number;
}

/** The day a session ends on, when it is not the one it starts on. */
function endDayText({ start, end }: SessionTimes, calendar: Calendar, { tag }: Writing) {
  const day = localDay(end, calendar);
  if (day === localDay(start, calendar)) return undefined;
  return dayText(day, tag, { weekday: "short", day: "numeric", month: "short" });
}

/** The day, the start, the end and the time played of a session. */
export function TimesFields({ times, onChange, calendar, writing, first }: FieldsProps) {
  const { t, tag, today } = writing;
  const twelveHour = usesTwelveHours(tag);
  return (
    <>
      <ShDateRow
        label={t("stats.edit.day")}
        title={t("stats.edit.day")}
        value={dateOf(localDay(times.start, calendar))}
        min={dateOf(first)}
        max={dateOf(today)}
        today={dateOf(today)}
        locale={tag}
        onChange={(date) => onChange(onDay(times, dayOf(date), calendar))}
        texts={{
          previous: t("stats.range.month-before"),
          next: t("stats.range.month-after"),
          choose: t("stats.range.choose"),
          none: "",
          cancel: t("stats.correct.cancel"),
        }}
      />
      <div className="ql-fields">
        <ShTimeField
          id="ql-session-start"
          label={t("stats.edit.start")}
          value={clockMinute(times.start, calendar)}
          step={5}
          twelveHour={twelveHour}
          onChange={(minute) => onChange(startingAt(times, minute, calendar))}
        />
        <ShTimeField
          id="ql-session-end"
          label={t("stats.edit.end")}
          description={endDayText(times, calendar, writing)}
          value={clockMinute(times.end, calendar)}
          step={5}
          twelveHour={twelveHour}
          onChange={(minute) => onChange(endingAt(times, minute, calendar))}
        />
        <ShDurationField
          id="ql-session-played"
          label={t("stats.correct.minutes")}
          value={Math.round(times.activeMs / SECOND)}
          step={5 * 60}
          onChange={(seconds) => onChange({ ...times, activeMs: seconds * SECOND })}
        />
      </div>
    </>
  );
}

interface AnswerProps {
  readonly changing: Changing;
  /** What the history says of the change; null while it is not open. */
  readonly answer: RevisionPreview | { readonly ok: false; readonly reason: Refusal } | null;
  /** The session a crossing change met. */
  readonly inTheWay?: Session;
  /** What a change beside another game can still do; saving, when left out. */
  readonly crossesBody?: string;
}

/** Why a change cannot be made, or which games it runs beside; nothing for a plain one. */
export function ChangeAnswer({ changing, answer, inTheWay, crossesBody }: AnswerProps) {
  const { t } = changing.writing;
  const said = answer ?? ({ ok: false, reason: "read-only" } as const);
  if (!said.ok) {
    const { title, body } = refusalText(said.reason, changing, inTheWay);
    return (
      <ShBanner focusable state="danger" title={title}>
        {body}
      </ShBanner>
    );
  }
  if (said.crosses.length === 0) return null;
  const games = crossingGames(said.crosses, changing);
  return (
    <ShBanner
      focusable
      state="warning"
      title={t("stats.edit.crosses", { count: games.length, game: games[0] })}
    >
      {crossesBody ?? t("stats.edit.crosses-body")}
    </ShBanner>
  );
}

/** Cancel and the action, side by side; the action off while the change is refused. */
export function DialogActions(props: {
  readonly label: string;
  readonly off: boolean;
  readonly onAct: () => void;
  readonly onCancel: () => void;
  readonly cancel: string;
}) {
  return (
    <>
      <ShButton shape="wide" onActivate={props.onCancel}>
        {props.cancel}
      </ShButton>
      <ShButton shape="wide" variant="primary" disabled={props.off} onActivate={props.onAct}>
        {props.label}
      </ShButton>
    </>
  );
}

/** What the session was observed as, or that nobody observed it. */
function observedText(session: Session, { history, writing }: Changing): string {
  const { t } = writing;
  if (isAdded(session)) return t("stats.session.added");
  const observed = observedOf(session, history);
  return t("stats.edit.observed", {
    hours: hoursText(observed.start, observed.end, writing),
    duration: timePlayedText(session.corrected?.observedMs ?? observed.activeMs, t),
  });
}

interface EditProps extends Changing {
  readonly session: Session;
  readonly close: () => void;
}

/** The change the fields ask for: the hours go with it only once they were moved. */
function editOf(session: Session, times: SessionTimes) {
  const { start, end, activeMs } = times;
  const moved = isMoved(times);
  const change: SessionChange = {
    kind: "times",
    session: session.id,
    activeMs: wholeSeconds(times),
    ...(moved && { start, end }),
  };
  return { change, same: !moved && activeMs === session.activeMs };
}

/** The fields' state, what the history answers to them and the saving. */
function useEdit(props: EditProps) {
  const { session, engine, writing, close } = props;
  const [times, setTimes] = useState(() => openedAt(session));
  const [refused, setRefused] = useState<Refusal>();
  const { change, same } = editOf(session, times);
  const asked = same ? ({ ok: true, crosses: [] } as const) : engine.previewRevision(change);
  const answer = refused ? ({ ok: false, reason: refused } as const) : asked;
  const off = same || asked?.ok !== true || (refused !== undefined && refused !== "unsaved");
  const save = async () => {
    if (off) return;
    const outcome = await revised(engine, change);
    if (!outcome.ok) return setRefused(outcome.reason);
    close();
    props.onChanged({
      title: writing.t("stats.changed.times"),
      body: sessionLine({ ...session, start: times.start, activeMs: times.activeMs }, writing),
      revision: outcome.revision,
    });
  };
  const set = (next: SessionTimes) => {
    setRefused(undefined);
    setTimes(next);
  };
  return { times, set, answer, off, save: () => void save() };
}

/** The dialog that sets a closed session's hours and time played. */
export function EditSession(props: EditProps) {
  const { session, writing, close } = props;
  const { t, today } = writing;
  const edit = useEdit(props);
  return (
    <ShModal
      title={t("stats.edit.title")}
      description={joined([props.named(session), observedText(session, props)], t)}
      onCancel={close}
      onConfirm={edit.save}
      confirmHint={t("stats.correct.save")}
      actions={
        <DialogActions
          label={t("stats.correct.save")}
          cancel={t("stats.correct.cancel")}
          off={edit.off}
          onAct={edit.save}
          onCancel={close}
        />
      }
    >
      <DialogBody note={t("stats.edit.kept")}>
        <TimesFields
          times={edit.times}
          onChange={edit.set}
          calendar={props.calendar}
          writing={writing}
          first={today - props.retentionDays + 1}
        />
        <ChangeAnswer
          changing={props}
          answer={edit.answer}
          inTheWay={sessionInTheWay(props.history, session, edit.times.start, edit.times.end)}
        />
      </DialogBody>
    </ShModal>
  );
}
