// The save reading over the ports an edition gives. The core reads no save itself; an edition
// without the ports offers no save reading.
import type {
  AchievementsProvider,
  SavesListCleared,
  SavesListStatus,
  SavesRefreshOptions,
  SessionStart,
} from "@open-gaming-tools/game-progress";
import type { ShSettingsPort } from "@shelveslabs/ui";
import { createStore, type Engine, type Store } from "../index";
import {
  SAVES_LIST_DAYS,
  type SavesFacts,
  type SavesList,
  type SavesPort,
  type SavesThrough,
} from "./saves";
import { canCompare, daysOf, savesAreOn } from "./saves-rules";

/**
 * The saves as a session starts.
 * @since 0.3.0
 */
export type FirstLook = Pick<SessionStart, "tracking" | "lastSaveAt"> &
  Partial<Pick<SessionStart, "steamIds" | "complete">>;

/**
 * What the running session changed: whether the game saved, or null where the looks cannot tell.
 * @since 0.3.0
 */
export interface SavesCheck {
  readonly saved: boolean | null;
}

/**
 * Where the saves come from. The engine's client of `@open-gaming-tools/game-progress` is one as it
 * is; a source with less leaves out what it does not have.
 * @since 0.3.0
 */
export interface SavesFeed {
  /** Checks the list of save places; left out by a source that keeps none for the edition. */
  refresh?(options: SavesRefreshOptions): Promise<SavesListStatus>;
  /** Both looks are told when the session started, in ms since the epoch. */
  sessionStart(appId: number, start: number): Promise<FirstLook>;
  sessionCheck(appId: number, start: number): Promise<SavesCheck>;
  /** Left out by a source that keeps nothing of a session. */
  sessionEnd?(appId: number): Promise<unknown>;
  /** Removes what the source keeps, and says whether all of it went; left out by one that keeps
   *  nothing for the edition. */
  clear?(): Promise<Pick<SavesListCleared, "cleared">>;
  /** The plugin that reads the saves, where it is not this one. */
  readonly through?: SavesThrough;
}

/**
 * A game's saves and achievements, as an edition gives them.
 * @since 0.3.0
 */
export interface GameProgressPorts {
  readonly saves: SavesFeed;
  readonly achievements: AchievementsProvider;
}

/**
 * The save reading as an edition runs it.
 * @since 0.3.0
 */
export interface SavesReading extends SavesPort {
  /** Whether saves are read now: turned on, accepted and with a source that answers. */
  readonly active: Store<{ readonly on: boolean }>;
  /** The look at the saves the running session started with, once it is taken; undefined without
   *  one. */
  firstLook(appId: number): Promise<FirstLook | undefined>;
  /** What the running session changed so far; undefined where there is nothing to compare. */
  check(appId: number): Promise<SavesCheck | undefined>;
  /** Follows the switch and the sessions; returns the stop. */
  follow(): () => void;
}

/**
 * What {@link createSavesReading} needs.
 * @since 0.3.0
 */
export interface SavesReadingOptions {
  readonly saves: SavesFeed;
  readonly settings: Pick<ShSettingsPort, "get" | "subscribe">;
  readonly engine: Pick<Engine, "state" | "current">;
  /** Hears what failed, and why. */
  readonly onError?: (where: string, error: unknown) => void;
}

const UNREAD: SavesFacts = {
  known: 0,
  installed: 0,
  checkedAt: null,
  checking: false,
  failed: false,
  erasing: false,
};

const factsOf = ({
  known,
  installed,
  checkedAt,
  problem,
}: SavesListStatus): Partial<SavesFacts> => ({
  known,
  installed,
  checkedAt,
  checking: false,
  failed: problem !== null,
});

interface ListOptions extends Pick<SavesReadingOptions, "settings"> {
  readonly refresh: SavesFeed["refresh"];
  /** Removes what is kept, once nothing asked before can write it again. */
  readonly erase: SavesList["erase"];
  readonly isOn: () => boolean;
  readonly onError: (error: unknown) => void;
}

// The list of save places: one check at a time, whose answer counts only while the reading is on.
function followedList({ refresh, erase, settings, isOn, onError }: ListOptions) {
  if (!refresh) return undefined;
  const state = createStore(UNREAD);
  let running: Promise<void> | null = null;
  const answer = (facts: Partial<SavesFacts>) => {
    running = null;
    state.set({ ...state.get(), checking: false, ...(isOn() && facts) });
  };
  const check = (force: boolean) => {
    state.set({ ...state.get(), checking: true });
    if (running) return;
    running = refresh({ everyDays: daysOf(settings, SAVES_LIST_DAYS), force }).then(
      (status) => answer(factsOf(status)),
      (error) => {
        onError(error);
        answer({ failed: true });
      },
    );
  };
  let days: number | null = null;
  const chosenDays = () => (isOn() ? daysOf(settings, SAVES_LIST_DAYS) : null);
  return {
    port: {
      state,
      checkNow: () => check(true),
      erase:
        erase &&
        (async () => {
          state.set({ ...state.get(), erasing: true });
          await running;
          const erased = await erase();
          state.set(erased ? UNREAD : { ...state.get(), erasing: false });
          return erased;
        }),
    },
    check: () => check(false),
    /** Checks as the reading is turned on, and as the user chooses other days. */
    follow() {
      const chosen = chosenDays();
      if (chosen === days) return;
      days = chosen;
      state.set({ ...state.get(), checking: chosen !== null });
      if (chosen !== null) check(false);
    },
  };
}

interface Session {
  readonly appId: number;
  readonly start: number;
  readonly look: Promise<FirstLook | undefined>;
}

const isSame = (session: Session | null, running: ReturnType<Engine["current"]>) =>
  session?.appId === running?.appId && session?.start === running?.start;

// A look at the saves as each session starts and ends, one after the other: the look a session
// starts with is never closed by the end of the one before it.
function followedSessions(options: SavesReadingOptions, isOn: () => boolean) {
  const { saves, engine } = options;
  let session: Session | null = null;
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(ask: () => Promise<T> | undefined, where: string): Promise<T | undefined> => {
    const answer = last
      .then(() => (isOn() ? ask() : undefined))
      .catch((error) => {
        options.onError?.(where, error);
        return undefined;
      });
    last = answer;
    return answer;
  };
  const begin = ({ appId, start }: { appId: number; start: number }): Session => ({
    appId,
    start,
    look: inTurn(() => saves.sessionStart(appId, start), "a session's first look at the saves"),
  });
  const end = ({ appId }: Session) =>
    void inTurn(() => saves.sessionEnd?.(appId), "a session's saves");
  const runningNow = () => (isOn() ? engine.current() : null);
  const lookOf = async (appId: number) =>
    session?.appId === appId ? await session.look : undefined;

  return {
    lookOf,
    async check(appId: number) {
      const look = await lookOf(appId);
      const at = session;
      if (!canCompare(look) || at?.appId !== appId) return undefined;
      return inTurn(() => saves.sessionCheck(appId, at.start), "a check of the saves");
    },
    /** Resolves once nothing asked of the sessions is under way. */
    settled: () => last,
    /** Goes to the session that runs now; says whether one ended. */
    follow(): boolean {
      const running = runningNow();
      if (isSame(session, running)) return false;
      const ended = session;
      if (ended) end(ended);
      session = running && begin(running);
      return ended !== null;
    },
  };
}

async function erased(
  saves: SavesFeed,
  settled: Promise<unknown>,
  onError: SavesReadingOptions["onError"],
): Promise<boolean> {
  await settled;
  try {
    return (await saves.clear?.())?.cleared === true;
  } catch (error) {
    onError?.("the end of what the reading keeps", error);
    return false;
  }
}

/**
 * The save reading: a look at the saves as each session starts and ends and, where the source keeps
 * the list of save places, that list, checked at the days the user chose. Nothing is asked while it
 * is off, and what was asked before is left unheard.
 * @since 0.3.0
 * @example
 * const reading = createSavesReading({ saves: ports.saves, settings: settings.port, engine });
 * const stop = reading.follow();
 */
export function createSavesReading(options: SavesReadingOptions): SavesReading {
  const { saves, settings, engine, onError } = options;
  const { through } = saves;
  const active = createStore({ on: false });
  let on = false;
  const sessions = followedSessions(options, () => on);
  const list = followedList({
    refresh: saves.refresh?.bind(saves),
    erase: saves.clear && (() => erased(saves, sessions.settled(), onError)),
    settings,
    isOn: () => on,
    onError: (error) => onError?.("the list of save places", error),
  });

  const followSession = () => {
    // The chosen days are looked at again as a session ends, away from any game.
    if (sessions.follow() && on) list?.check();
  };
  // Who hears `active` finds the running session's look already asked for.
  const follow = () => {
    on = savesAreOn(settings) && !through?.state.get().missing;
    list?.follow();
    followSession();
    if (active.get().on !== on) active.set({ on });
  };

  return {
    active,
    list: list?.port,
    through,
    firstLook: sessions.lookOf,
    check: sessions.check,
    follow() {
      follow();
      const stops = [settings.subscribe(follow), engine.state.subscribe(followSession)];
      if (through) stops.push(through.state.subscribe(follow));
      return () => {
        on = false;
        for (const stop of stops) stop();
      };
    },
  };
}
