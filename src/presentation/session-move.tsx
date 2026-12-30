// A session given to another game, to another account or to both: a game picked from the ones the
// history has play of, the ones played on the session's day first.
import {
  type ShChoiceOption,
  ShDropdownRow,
  ShEmptyState,
  ShScrollArea,
  ShSearchField,
  ShTickRow,
} from "@shelveslabs/ui";
import { useState } from "react";
import { localDay, type Session, type SessionChange } from "../index";
import { type AccountChoiceEngine, otherOptions } from "./account-choice";
import { sessionLine } from "./session-change";
import { ChangeDialog, type DialogProps, useChange } from "./session-dialog";
import { ChangeAnswer } from "./session-edit";
import { type KnownGame, knownGames } from "./session-games";
import { joined } from "./stats-text";

/** Who knows the accounts the history has play of, and the names they had here. */
export type AccountsEngine = Pick<AccountChoiceEngine, "state" | "accounts">;

interface MoveProps extends DialogProps {
  readonly session: Session;
  readonly accounts: AccountsEngine;
}

/** The value of the choice that leaves a session with no account. */
const NO_ACCOUNT = "";

/** The games played on the session's local day. */
function playedThatDay({ session, history, calendar }: MoveProps): ReadonlySet<number> {
  const day = localDay(session.start, calendar);
  const plays = [...history.sessions, ...history.open];
  return new Set(plays.filter((s) => localDay(s.start, calendar) === day).map((s) => s.appId));
}

/** The other games whose name has the text, the ones played that day first. */
function gamesFor(props: MoveProps, find: string, thatDay: ReadonlySet<number>): KnownGame[] {
  const { tag } = props.writing;
  const text = find.trim().toLocaleLowerCase(tag);
  const rank = ({ appId }: KnownGame) => Number(!thatDay.has(appId));
  return knownGames(props.history)
    .filter((game) => game.appId !== props.session.appId)
    .filter((game) => props.named(game).toLocaleLowerCase(tag).includes(text))
    .sort((a, b) => rank(a) - rank(b));
}

/** The accounts a session can be of: the one signed in, the others, and none. */
function accountOptions({ accounts, writing }: MoveProps): ShChoiceOption[] {
  const { t } = writing;
  const { account, accountNames } = accounts.state.get();
  const others = accounts.accounts().filter((id) => id !== account);
  return [
    ...(account === null ? [] : [{ value: account, label: t("stats.account.this") }]),
    ...otherOptions(others, accountNames, t),
    { value: NO_ACCOUNT, label: t("stats.account.none") },
  ];
}

/** The account a move names; nothing while it is the session's own. */
function accountMoved(session: Session, account: string) {
  if (account === (session.account ?? NO_ACCOUNT)) return {};
  return { account: account === NO_ACCOUNT ? null : account };
}

/** The move the dialog asks for; null while the game and the account are the session's own. */
function moveOf(session: Session, game: KnownGame | undefined, account: string) {
  const moved = accountMoved(session, account);
  if (!game && !("account" in moved)) return null;
  const change: SessionChange = {
    kind: "move",
    sessions: [session.id],
    ...(game && { appId: game.appId, name: game.name }),
    ...moved,
  };
  return change;
}

interface GamesProps {
  readonly games: readonly KnownGame[];
  readonly thatDay: ReadonlySet<number>;
  readonly picked: number | undefined;
  readonly onPick: (appId: number | undefined) => void;
  readonly props: MoveProps;
}

/** The games in rows to tick, one at most. */
function Games({ games, thatDay, picked, onPick, props }: GamesProps) {
  const { t } = props.writing;
  if (games.length === 0) return <ShEmptyState title={t("stats.move.none")} />;
  return (
    <ShScrollArea maxHeight={200} label={t("stats.move.games")} followFocus>
      {games.map((game) => (
        <ShTickRow
          key={game.appId}
          label={props.named(game)}
          description={thatDay.has(game.appId) ? t("stats.move.that-day") : undefined}
          checked={picked === game.appId}
          onChange={(on) => onPick(on ? game.appId : undefined)}
        />
      ))}
    </ShScrollArea>
  );
}

/** The search, the game picked, the account and what the history answers to them. */
function useMove(props: MoveProps) {
  const { session, writing } = props;
  const { t } = writing;
  const [find, setFind] = useState("");
  const [picked, setPicked] = useState<number>();
  const [account, setAccount] = useState(session.account ?? NO_ACCOUNT);
  const thatDay = playedThatDay(props);
  const games = gamesFor(props, find, thatDay);
  const game = knownGames(props.history).find(({ appId }) => appId === picked);
  const made = useChange(props, moveOf(session, game, account), () => ({
    title: game
      ? t("stats.changed.moved", { game: props.named(game) })
      : t("stats.changed.account"),
    body: sessionLine(session, writing),
  }));
  return { find, setFind, picked, setPicked, account, setAccount, thatDay, games, made };
}

/** The dialog that gives a closed session to another game or account. */
export function MoveSession(props: MoveProps) {
  const { session, writing } = props;
  const { t } = writing;
  const move = useMove(props);
  const label = t("stats.move.account");
  return (
    <ChangeDialog
      title={t("stats.move.title")}
      description={joined([props.named(session), sessionLine(session, writing)], t)}
      label={t("stats.move.confirm")}
      cancel={t("stats.correct.cancel")}
      off={move.made.off}
      onAct={move.made.act}
      close={props.close}
    >
      <ShSearchField
        label={t("stats.move.find")}
        placeholder={t("stats.move.find")}
        clearLabel={t("stats.move.clear")}
        value={move.find}
        onChange={move.setFind}
      />
      <Games
        games={move.games}
        thatDay={move.thatDay}
        picked={move.picked}
        onPick={move.setPicked}
        props={props}
      />
      {props.accounts.accounts().length < 2 ? null : (
        <ShDropdownRow
          label={label}
          menuTitle={label}
          options={accountOptions(props)}
          value={move.account}
          onChange={move.setAccount}
        />
      )}
      {move.made.answer?.ok === false ? (
        <ChangeAnswer changing={props} answer={move.made.answer} />
      ) : null}
    </ChangeDialog>
  );
}
