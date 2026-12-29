// What the panel shows beside a card once it is pressed: the game's name and reason, its banner, how
// much it was played today, this week and on this device, its last sessions, and the way to its
// statistics. It is a narrow column, so its labels are single words and its dates short.
import { ShButton, ShSection, ShValueRow } from "@shelveslabs/ui";
import { useState } from "react";
import {
  type AccountScope,
  dayIndex,
  type Engine,
  type PlayHistory,
  type Session,
  scopedHistory,
  systemClock,
  type Translate,
} from "../index";
import { shownScope } from "./account-choice";
import type { ArtMemory } from "./art";
import { chainKey, useArtChain } from "./art-chain";
import type { PresentationKey } from "./catalogs";
import { exactDuration } from "./game-detail";

/**
 * What {@link gamePlay} needs from the engine.
 * @since 0.3.0
 */
export type GamePlayEngine = Pick<
  Engine,
  "state" | "today" | "detail" | "accounts" | "historyView"
>;

/**
 * A game's play at a glance, of the accounts the statistics count.
 * @since 0.3.0
 */
export interface GamePlay {
  /** Active time today, in ms. */
  readonly todayMs: number;
  /** Active time this week, in ms. */
  readonly weekMs: number;
  /** Active time of all the play of this device the history holds, in ms. */
  readonly deviceMs: number;
  /** The sessions of that play. */
  readonly sessions: number;
  /** The newest finished sessions, on any device. */
  readonly last: readonly LastSession[];
}

/**
 * One of a game's last sessions.
 * @since 0.3.0
 */
export interface LastSession extends Pick<Session, "id" | "start" | "activeMs"> {
  /** Whether it started within the last seven days, today included. */
  readonly recent: boolean;
}

/** How many of a game's last sessions are shown. */
const LAST_SESSIONS = 3;
const WEEK_DAYS = 7;

const accountIn = (scope: AccountScope, signedIn: string | null) => {
  if (typeof scope !== "string") return scope.account;
  return scope === "signed-in" ? signedIn : undefined;
};

const NO_HISTORY: PlayHistory = { device: "", sessions: [], open: [], daily: [] };

function deviceTotals(play: PlayHistory) {
  const here = scopedHistory(play, { device: play.device });
  const whole = [...here.sessions, ...here.open];
  return {
    deviceMs: [...whole, ...here.daily].reduce((sum, p) => sum + p.activeMs, 0),
    sessions: whole.length + here.daily.reduce((sum, day) => sum + day.sessions, 0),
  };
}

function lastSessions(play: PlayHistory, today: number): LastSession[] {
  const dayOf = (at: number) => dayIndex(at, systemClock.tzOffsetMin(at));
  return [...play.sessions]
    .sort((a, b) => b.start - a.start)
    .slice(0, LAST_SESSIONS)
    .map(({ id, start, activeMs }) => ({
      id,
      start,
      activeMs,
      recent: today - dayOf(start) < WEEK_DAYS,
    }));
}

/**
 * Reads a game's play from the engine, with the accounts the statistics page counts.
 * @since 0.3.0
 */
export function gamePlay(engine: GamePlayEngine, appId: number): GamePlay {
  const { scope, account } = engine.state.get();
  const counted = shownScope(scope, account, engine.accounts());
  const play = scopedHistory(engine.historyView()?.view ?? NO_HISTORY, {
    account: accountIn(counted, account),
    games: new Set([appId]),
  });
  const timeIn = (span: "today" | "week") => engine.detail(appId, span, counted).game?.activeMs;
  return {
    todayMs: timeIn("today") ?? 0,
    weekMs: timeIn("week") ?? 0,
    ...deviceTotals(play),
    last: lastSessions(play, engine.today()),
  };
}

const RECENT = { weekday: "short", hour: "numeric", minute: "2-digit" } as const;
const EARLIER = { day: "numeric", month: "short" } as const;

const startText = (session: LastSession, tag: string) =>
  new Intl.DateTimeFormat(tag, session.recent ? RECENT : EARLIER).format(session.start);

const NO_PLAY = "—";

interface BannerProps {
  readonly appId: number;
  readonly candidates: readonly string[];
  readonly memory?: ArtMemory;
}

function BannerImage(props: BannerProps) {
  const chain = useArtChain(props.memory, props.appId, "header", props.candidates);
  const [loaded, setLoaded] = useState(false);
  if (chain.address === undefined) return null;
  // It takes no room until it loads, so a game without one leaves no gap; a new revision of the
  // same picture keeps the one on screen meanwhile.
  return (
    <img
      className="ql-play-banner"
      src={chain.src}
      alt=""
      draggable={false}
      hidden={!loaded}
      onLoad={(event) => {
        chain.onLoad(event);
        setLoaded(event.currentTarget.naturalWidth > 0);
      }}
      onError={() => {
        chain.onError();
        setLoaded(false);
      }}
    />
  );
}

/** What {@link GamePlayView} draws from. */
interface GamePlayViewProps extends BannerProps {
  readonly name: string;
  readonly reason: string;
  readonly play: GamePlay;
  /** The language dates are written in. */
  readonly tag: string;
  readonly t: Translate<PresentationKey>;
  readonly onOpenStats: () => void;
}

/** A game's play in the column beside the panel. Every line is a focus stop, so the D-pad reaches
 *  the end of a column that scrolls. */
export function GamePlayView(props: GamePlayViewProps) {
  const { play, t } = props;
  const time = (ms: number) => (ms > 0 ? exactDuration(ms, t) : NO_PLAY);
  const totals = [
    [t("overlay.play.today"), time(play.todayMs)],
    [t("overlay.play.week"), time(play.weekMs)],
    [t("overlay.play.device"), time(play.deviceMs)],
    [t("overlay.play.sessions"), play.sessions > 0 ? String(play.sessions) : NO_PLAY],
  ];
  return (
    <>
      <ShSection own title={props.name} note={props.reason} />
      <BannerImage key={chainKey(props.candidates)} {...props} />
      <ShSection own className="ql-play-totals">
        {totals.map(([label, value]) => (
          <ShValueRow own key={label} label={label} value={value} focusable />
        ))}
      </ShSection>
      {play.last.length > 0 ? (
        <ShSection own title={t("overlay.play.last")}>
          {play.last.map((session) => (
            <ShValueRow
              own
              key={session.id}
              label={startText(session, props.tag)}
              value={time(session.activeMs)}
              focusable
            />
          ))}
        </ShSection>
      ) : null}
      <ShSection own>
        <ShButton own shape="wide" onActivate={props.onOpenStats}>
          {t("overlay.play.stats")}
        </ShButton>
      </ShSection>
    </>
  );
}
