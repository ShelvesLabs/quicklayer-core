// A session nobody captured, written by hand: its game, its day, its hours and the time played.
// The history tells it apart from the observed ones ever after.
import { ShDropdownRow } from "@shelveslabs/ui";
import { useMemo, useState } from "react";
import { MINUTE, type SessionChange, systemClock } from "../index";
import { sessionInTheWay } from "./session-change";
import { ChangeDialog, type DialogProps, useChange } from "./session-dialog";
import { ChangeAnswer, TimesFields } from "./session-edit";
import { knownGames } from "./session-games";
import { instantAt, openedAt, type SessionTimes, wholeSeconds } from "./session-times";
import { momentText, timePlayedText } from "./stats-text";

/** A game as a session names it. */
interface Game {
  readonly appId: number;
  readonly name?: string;
}

/** What says whose the new session is and where its fields open. */
export interface AddSessionOf {
  /** The game the session is of; the dialog asks for one without it. */
  readonly game?: Game;
  /** The day the fields open on; today without it. */
  readonly day?: number;
  /** The account signed in, which the session is of. */
  readonly account: string | null;
}

type AddProps = DialogProps & AddSessionOf;

const LAST_END = 21 * 60;
const STEP_MS = 5 * MINUTE;
const LENGTH_MS = 60 * MINUTE;

/** An hour that ends at nine at night, or at the last minutes of a day still going: soon after
 *  midnight it starts the day before. */
function firstTimes(day: number, { calendar }: AddProps): SessionTimes {
  const now = systemClock.now();
  const last = Math.floor(now / STEP_MS) * STEP_MS;
  const end = Math.min(last, instantAt(day, LAST_END, now, calendar));
  return openedAt({ start: end - LENGTH_MS, end, activeMs: LENGTH_MS });
}

/** The session the fields ask for. */
function addOf(game: Game | undefined, times: SessionTimes, props: AddProps): SessionChange | null {
  if (!game) return null;
  return {
    kind: "add",
    appId: game.appId,
    ...(game.name !== undefined && { name: game.name }),
    ...(props.account !== null && { account: props.account }),
    start: times.start,
    end: times.end,
    activeMs: wholeSeconds(times),
  };
}

interface ChoiceProps {
  readonly games: readonly Game[];
  readonly game: Game | undefined;
  readonly onChange: (game: Game | undefined) => void;
  readonly props: AddProps;
}

/** Which game the session is of, among the ones the history has play of. */
function GameChoice({ games, game, onChange, props }: ChoiceProps) {
  const label = props.writing.t("stats.add.game");
  return (
    <ShDropdownRow
      label={label}
      menuTitle={label}
      options={games.map((each) => ({ value: String(each.appId), label: props.named(each) }))}
      value={String(game?.appId)}
      onChange={(value) => onChange(games.find(({ appId }) => String(appId) === value))}
    />
  );
}

/** The fields' state and what the history answers to them. */
function useAdd(props: AddProps) {
  const { t, tag, today } = props.writing;
  const games = useMemo(() => knownGames(props.history), [props.history]);
  const [game, setGame] = useState<Game | undefined>(props.game ?? games[0]);
  const [times, setTimes] = useState(() => firstTimes(props.day ?? today, props));
  const made = useChange(props, addOf(game, times, props), () => ({
    title: t("stats.changed.added"),
    body: `${game ? props.named(game) : ""}, ${momentText(times.start, tag)}, ${timePlayedText(times.activeMs, t)}`,
  }));
  return { games, game, setGame, times, setTimes, made };
}

/** The dialog that adds a session by hand. */
export function AddSession(props: AddProps) {
  const { writing, history } = props;
  const { t, today } = writing;
  const { games, game, setGame, times, setTimes, made } = useAdd(props);
  const inTheWay =
    game && sessionInTheWay(history, { id: "", appId: game.appId }, times.start, times.end);
  return (
    <ChangeDialog
      title={
        props.game ? t("stats.add.title", { game: props.named(props.game) }) : t("stats.add.button")
      }
      label={t("stats.add.confirm")}
      cancel={t("stats.correct.cancel")}
      off={made.off}
      onAct={made.act}
      close={props.close}
      note={t("stats.add.note")}
    >
      {props.game ? null : (
        <GameChoice games={games} game={game} onChange={setGame} props={props} />
      )}
      <TimesFields
        times={times}
        onChange={setTimes}
        calendar={props.calendar}
        writing={writing}
        first={today - props.retentionDays + 1}
      />
      <ChangeAnswer
        changing={props}
        answer={made.answer}
        inTheWay={inTheWay}
        crossesBody={t("stats.add.crosses-body")}
      />
    </ChangeDialog>
  );
}
