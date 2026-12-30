// One session made of several of the same game, account and device: it runs from the first start
// to the last end, and its time played is the sum, so what lies between them is not play.
import { ShBanner, ShTickRow, ShValueRow } from "@shelveslabs/ui";
import { useState } from "react";
import { DAY, type Session, type SessionChange } from "../index";
import { sessionLine, spanText } from "./session-change";
import { ChangeDialog, type DialogProps, useChange } from "./session-dialog";
import { ChangeAnswer } from "./session-edit";
import type { ShownHistory } from "./stats-reader";
import { joined, momentText, timePlayedText } from "./stats-text";

interface JoinProps extends DialogProps {
  readonly session: Session;
}

/** How long after one session ends the other starts; none when they run side by side. */
const gapOf = (a: Session, b: Session) => Math.max(0, b.start - a.end, a.start - b.end);

/** The game's other closed sessions on the same account and device within a day, nearest first. */
function candidates(session: Session, history: ShownHistory): Session[] {
  const lane = (s: Session) => `${s.device ?? history.device}/${s.appId}/${s.account ?? ""}`;
  return history.sessions
    .filter((other) => other.id !== session.id && lane(other) === lane(session))
    .filter((other) => gapOf(session, other) <= DAY)
    .sort((a, b) => gapOf(session, a) - gapOf(session, b));
}

/** What joining gives: the hours, the time played and how much of the hours is between them. */
function resultOf(sessions: readonly Session[]) {
  const start = Math.min(...sessions.map((s) => s.start));
  const end = Math.max(...sessions.map((s) => s.end));
  const activeMs = sessions.reduce((sum, s) => sum + s.activeMs, 0);
  const covered = sessions.reduce((sum, s) => sum + s.end - s.start, 0);
  return { start, end, activeMs, betweenMs: Math.max(0, end - start - covered) };
}

/** Where the other session lies from this one, as its row says it. */
function placeText(session: Session, other: Session, { writing }: JoinProps): string {
  const { t } = writing;
  const gap = gapOf(session, other);
  if (gap === 0) return t("stats.join.beside");
  const duration = timePlayedText(gap, t);
  return t(other.start < session.start ? "stats.join.before" : "stats.join.after", { duration });
}

function Result({ sessions, props }: { sessions: readonly Session[]; props: JoinProps }) {
  const { writing, calendar } = props;
  const { t } = writing;
  const { start, end, activeMs, betweenMs } = resultOf(sessions);
  const between =
    betweenMs > 0 ? t("stats.join.between", { duration: timePlayedText(betweenMs, t) }) : "";
  return (
    <ShValueRow
      label={t("stats.join.result")}
      description={`${spanText(start, end, writing, calendar)}. ${between}`.trim()}
      value={timePlayedText(activeMs, t)}
    />
  );
}

/** The sessions ticked, the nearest one to begin with, and what the history answers to them. */
function useJoin(props: JoinProps, others: readonly Session[]) {
  const { session, writing } = props;
  const [ticked, setTicked] = useState<readonly string[]>(() =>
    others.slice(0, 1).map((s) => s.id),
  );
  const chosen = [session, ...others.filter(({ id }) => ticked.includes(id))].sort(
    (a, b) => a.start - b.start,
  );
  const change: SessionChange | null =
    chosen.length < 2 ? null : { kind: "join", sessions: chosen.map(({ id }) => id) };
  const made = useChange(props, change, () => ({
    title: writing.t("stats.changed.joined"),
    body: sessionLine({ ...session, ...resultOf(chosen) }, writing),
  }));
  const tick = (id: string, on: boolean) =>
    setTicked(on ? [...ticked, id] : ticked.filter((each) => each !== id));
  return { ticked, tick, chosen, made, asked: change !== null };
}

/** The dialog that joins a closed session with others near it. */
export function JoinSessions(props: JoinProps) {
  const { session, writing } = props;
  const { t, tag } = writing;
  const others = candidates(session, props.history);
  const { ticked, tick, chosen, made, asked } = useJoin(props, others);
  return (
    <ChangeDialog
      title={t("stats.join.title")}
      description={joined([props.named(session), sessionLine(session, writing)], t)}
      label={t("stats.join.confirm")}
      cancel={t("stats.correct.cancel")}
      off={made.off}
      onAct={made.act}
      close={props.close}
      note={t("stats.join.same")}
    >
      {others.map((other) => (
        <ShTickRow
          key={other.id}
          label={momentText(other.start, tag)}
          description={joined(
            [timePlayedText(other.activeMs, t), placeText(session, other, props)],
            t,
          )}
          checked={ticked.includes(other.id)}
          onChange={(on) => tick(other.id, on)}
        />
      ))}
      {others.length === 0 ? (
        <ShBanner focusable state="info" title={t("stats.join.none")}>
          {t("stats.join.none-body")}
        </ShBanner>
      ) : null}
      {asked ? <Result sessions={chosen} props={props} /> : null}
      {asked ? <ChangeAnswer changing={props} answer={made.answer} /> : null}
    </ChangeDialog>
  );
}
