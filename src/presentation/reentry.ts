// Reentry: whether the running game's session is a return after a break, what the history, the
// saves and the achievements say of the game, and until when its card says so.
import { identitiesFrom, steamIdsOf, steamRef } from "@open-gaming-tools/game-identity";
import type {
  AchievementMark,
  AchievementsProvider,
  GameAchievements,
} from "@open-gaming-tools/game-progress";
import type { ShSettingsPort } from "@shelveslabs/ui";
import {
  type Clock,
  createStore,
  DAY,
  dayIndex,
  type Engine,
  type PlayHistory,
  scopedHistory,
  type Store,
} from "../index";
import { accountIn, shownScope } from "./account-choice";
import { REENTRY_AFTER, REENTRY_BAR, REENTRY_KEEP_BAR, REENTRY_SWITCH } from "./saves";
import type { FirstLook, SavesReading } from "./saves-reading";
import { canCompare, daysOf } from "./saves-rules";

/**
 * One achievement of the bar.
 * @since 0.3.0
 */
export type ReentryMark = Pick<
  AchievementMark,
  "id" | "name" | "image" | "unlocked" | "hidden" | "progress"
>;

/**
 * The achievements under Reentry, in the order the provider chose.
 * @since 0.3.0
 */
export interface ReentryAchievements {
  readonly unlocked: number;
  readonly total: number;
  readonly marks: readonly ReentryMark[];
}

/**
 * What the history holds of a game before a session.
 * @since 0.3.0
 */
export interface PastPlay {
  /** When its last session ended, in ms since the epoch. */
  readonly end: number;
  /** That session; left out where only a day's total of several is kept. */
  readonly last?: { readonly start: number; readonly activeMs: number };
  /** Active time of all of it, in ms. */
  readonly activeMs: number;
  /** How many sessions. */
  readonly sessions: number;
}

/**
 * Reentry for the running game.
 * @since 0.3.0
 */
export interface ReentryView {
  readonly appId: number;
  /** False once it shrank, at a new save or by the user. */
  readonly open: boolean;
  /** When the running session started, in ms since the epoch. */
  readonly start: number;
  readonly past: PastPlay;
  /** When the game last saved before the session; left out with no save found. */
  readonly savedAt?: number;
  /** With the bar on; once shrunk, only while the bar is kept. */
  readonly achievements?: ReentryAchievements;
}

/**
 * Reentry as the cards show it.
 * @since 0.3.0
 */
export interface ReentryPort {
  readonly state: Store<{ readonly reentry: ReentryView | null }>;
  /** Back to the running game's usual card, until the user opens it again. */
  shrink(): void;
  /** Opens it again, until the session ends. */
  reopen(): void;
}

/**
 * How often the running session's saves are looked at while Reentry is open.
 * @since 0.3.0
 */
export const REENTRY_CHECK_MS = 60_000;

/**
 * How long the card waits for the session's first look at the saves. One that comes later adds
 * the last save to the card.
 * @since 0.3.0
 */
export const REENTRY_LOOK_MS = 3_000;

// Every app id of the same game, itself and those the list of save places names with it.
function sameGame(appId: number, listed: readonly number[] = []): readonly number[] {
  const [game] = identitiesFrom([{ refs: [appId, ...listed].map(steamRef) }]);
  return game ? steamIdsOf(game) : [appId];
}

/**
 * What a history holds of these app ids before `before`, or undefined when it holds nothing.
 * @since 0.3.0
 */
export function pastPlay(
  history: PlayHistory,
  appIds: readonly number[],
  before: number,
): PastPlay | undefined {
  const play = scopedHistory(history, { games: new Set(appIds) });
  const whole = play.sessions.map((s) => ({ ...s, sessions: 1 }));
  const past = [...whole, ...play.daily].filter((p) => p.end <= before);
  if (past.length === 0) return undefined;
  const newest = past.reduce((a, b) => (b.end > a.end ? b : a));
  return {
    end: newest.end,
    last: newest.sessions === 1 ? { start: newest.start, activeMs: newest.activeMs } : undefined,
    activeMs: past.reduce((sum, p) => sum + p.activeMs, 0),
    sessions: past.reduce((sum, p) => sum + p.sessions, 0),
  };
}

/**
 * Whether a session that starts at `start` is a return: `afterDays` days since `end` or, for 0, on
 * a later local day.
 * @since 0.3.0
 */
export function isReturn(
  end: number,
  start: number,
  afterDays: number,
  { tzOffsetMin }: Pick<Clock, "tzOffsetMin">,
): boolean {
  if (afterDays > 0) return start - end >= afterDays * DAY;
  return dayIndex(start, tzOffsetMin(start)) > dayIndex(end, tzOffsetMin(end));
}

const barOf = (game: GameAchievements): ReentryAchievements | undefined =>
  game.total === 0 ? undefined : { unlocked: game.unlocked, total: game.total, marks: game.marks };

/**
 * Reentry as an edition runs it.
 * @since 0.3.0
 */
export interface Reentry extends ReentryPort {
  /** Follows the sessions and the switches; returns the stop. */
  follow(): () => void;
}

/**
 * What {@link createReentry} needs.
 * @since 0.3.0
 */
export interface ReentryOptions {
  readonly achievements: AchievementsProvider;
  /** The save reading, followed before Reentry so a session's first look is there to ask for. */
  readonly reading: Pick<SavesReading, "active" | "firstLook" | "check">;
  readonly settings: Pick<ShSettingsPort, "get" | "subscribe">;
  readonly engine: Pick<Engine, "state" | "current" | "historyView" | "accounts">;
  readonly clock: Pick<Clock, "tzOffsetMin">;
  /** Runs `run` every `ms` until the returned stop is called. */
  readonly every: (run: () => void, ms: number) => () => void;
  /** Hears what failed, and why. */
  readonly onError?: (where: string, error: unknown) => void;
}

interface Running {
  readonly appId: number;
  readonly start: number;
}

type Found = Omit<ReentryView, "open" | "achievements">;

interface Decided {
  readonly view: Found;
  /** The bar, asked for only with its switch on. */
  readonly bar?: ReentryAchievements;
  readonly withBar: boolean;
  /** Whether a new save of the session can be told. */
  readonly follows: boolean;
}

// The play of who is signed in, where the history has more than one account's.
function ownHistory(engine: ReentryOptions["engine"]): PlayHistory | undefined {
  const { account } = engine.state.get();
  const view = engine.historyView()?.view;
  const scope = shownScope("signed-in", account, engine.accounts());
  return view && scopedHistory(view, { account: accountIn(scope, account) });
}

// A look taken late may find a save of the session itself, and one that stopped at its limit may
// have missed a newer save than the one it found.
function savedBefore(start: number, look?: FirstLook): number | undefined {
  if (look?.complete === false) return undefined;
  const at = look?.lastSaveAt ?? null;
  return at !== null && at <= start ? at : undefined;
}

// What Reentry says of a session that is a return; nothing for any other.
function returnOf(options: ReentryOptions, running: Running, look?: FirstLook) {
  const { appId, start } = running;
  const history = ownHistory(options.engine);
  const past = history && pastPlay(history, sameGame(appId, look?.steamIds), start);
  const after = daysOf(options.settings, REENTRY_AFTER);
  if (!past || !isReturn(past.end, start, after, options.clock)) return undefined;
  return { appId, start, past, savedAt: savedBefore(start, look) } satisfies Found;
}

const wantsBar = (options: ReentryOptions) => options.settings.get()[REENTRY_BAR] === true;

async function readBar(options: ReentryOptions, appId: number, wanted: boolean) {
  if (!wanted) return undefined;
  try {
    const game = await options.achievements.read(appId);
    if (!game) throw new Error("no answer");
    return barOf(game);
  } catch (error) {
    options.onError?.("the achievements", error);
    return undefined;
  }
}

const keyOf = (running: Running | null) => running && `${running.appId}:${running.start}`;

const drawn = ({ view, bar }: Decided, open: boolean, kept: boolean): ReentryView => ({
  ...view,
  open,
  achievements: open || kept ? bar : undefined,
});

/**
 * Reentry: when a game starts after the break the user chose, its card opens as Reentry. It shrinks
 * at the session's first new save or when the user asks, and may be opened again until the session
 * ends.
 * @since 0.3.0
 * @example
 * const reentry = createReentry({ achievements, reading, settings: settings.port, engine,
 *   clock: systemClock, every });
 * const stop = reentry.follow();
 */
export function createReentry(options: ReentryOptions): Reentry {
  const { engine, settings, reading, every } = options;
  const state = createStore<{ readonly reentry: ReentryView | null }>({ reentry: null });
  const isOn = (id: string) => settings.get()[id] === true;
  let session: string | null = null;
  let decided: Decided | null = null;
  // How the user or the first new save left a session's card. It stays so until the session ends,
  // also when the reading stops and comes back meanwhile.
  let settled: { readonly session: string; readonly open: boolean } | null = null;
  const left = () => (settled?.session === session ? settled : null);
  let stopChecks: (() => void) | null = null;
  let stopWait = () => {};

  async function check() {
    const at = session;
    const look = decided && (await reading.check(decided.view.appId));
    if (look?.saved && session === at && !left()) settle(false);
  }
  // The saves are looked at only while a new one would shrink the card.
  const checkSaves = (needed: boolean) => {
    if (needed === (stopChecks !== null)) return;
    stopChecks?.();
    stopChecks = needed ? every(check, REENTRY_CHECK_MS) : null;
  };
  const show = () => {
    const open = left()?.open ?? true;
    const reentry = decided && drawn(decided, open, isOn(REENTRY_KEEP_BAR));
    if (reentry !== state.get().reentry) state.set({ reentry });
    checkSaves(decided?.follows === true && !left());
  };
  const settle = (open: boolean) => {
    if (!session || !decided) return;
    settled = { session, open };
    show();
  };

  // The bar's switch counts during the session too, and the card does not wait for the bar.
  async function followBar() {
    const withBar = wantsBar(options);
    const at = session;
    if (!decided || withBar === decided.withBar) return;
    decided = { ...decided, bar: undefined, withBar };
    takeBar(at, withBar, await readBar(options, decided.view.appId, withBar));
  }
  const takeBar = (at: string | null, withBar: boolean, bar?: ReentryAchievements) => {
    if (session !== at || decided?.withBar !== withBar) return;
    decided = { ...decided, bar };
    show();
  };
  // Decides once with what is known, and again as a late look comes.
  const decide = (running: Running, look?: FirstLook) => {
    const view = returnOf(options, running, look);
    decided = view ? { withBar: false, ...decided, view, follows: canCompare(look) } : null;
    show();
    void followBar();
  };
  const begin = (running: Running, key: string) => {
    stopWait = every(() => {
      stopWait();
      decide(running);
    }, REENTRY_LOOK_MS);
    void reading.firstLook(running.appId).then((look) => {
      if (session !== key) return;
      stopWait();
      decide(running, look);
    });
  };
  const leave = () => {
    stopWait();
    session = null;
    decided = null;
    show();
  };
  const runningNow = () =>
    reading.active.get().on && isOn(REENTRY_SWITCH) ? engine.current() : null;
  const followSession = () => {
    const running = runningNow();
    const key = keyOf(running);
    if (key === session) return;
    leave();
    session = key;
    if (running && key) begin(running, key);
  };
  const followSettings = () => {
    followSession();
    if (!decided) return;
    void followBar();
    show();
  };

  return {
    state,
    shrink: () => settle(false),
    reopen: () => settle(true),
    follow() {
      followSession();
      const stops = [
        settings.subscribe(followSettings),
        reading.active.subscribe(followSession),
        engine.state.subscribe(followSession),
        leave,
      ];
      return () => {
        for (const stop of stops) stop();
      };
    },
  };
}
