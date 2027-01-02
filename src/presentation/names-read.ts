import { createStore, MINUTE, SECOND, systemClock, systemScheduler } from "../index";
import type { GameNames } from "./names";

const AT_ONCE = 4;
const DEADLINE = 20 * SECOND;
// The longest a card waits for a name before it shows the app id.
const HOLD = 3 * SECOND;
// How long a game is taken to have no name, and a failure already told is not told again.
const NAMELESS = 10 * MINUTE;
const TOGETHER = 100;

const NO_ANSWER = new Error("the client did not answer in time");

interface Game {
  readonly appId: number;
  name?: string;
  /** A card may still wait for it. */
  isHeld: boolean;
  isAsked: boolean;
  /** When a missing name may be read again. */
  dueAt: number;
}

function withDeadline(reading: Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = systemScheduler.setTimeout(() => reject(NO_ANSWER), DEADLINE);
    void reading.finally(() => systemScheduler.clearTimeout(timer)).then(resolve, reject);
  });
}

/** Calls `draw` at once, and once more for all the calls made shortly after. */
function drawnTogether(draw: () => void): () => void {
  let isRecent = false;
  let isMissing = false;
  const settle = () => {
    isRecent = false;
    if (isMissing) call();
  };
  const call = () => {
    isMissing = isRecent;
    if (isRecent) return;
    isRecent = true;
    draw();
    systemScheduler.setTimeout(settle, TOGETHER);
  };
  return call;
}

/** The same failure of many games is told once. */
function tellerOf(onError: (error: unknown) => void) {
  const quietUntil = new Map<string, number>();
  return (error: unknown) => {
    const kind = String(error);
    const now = systemClock.mono();
    if (now < (quietUntil.get(kind) ?? 0)) return;
    quietUntil.set(kind, now + NAMELESS);
    onError(error);
  };
}

/**
 * Names read by a call that answers later. Until `retry` or a late answer brings it, a game whose
 * read failed, came empty or took too long has no name; once it has one, it keeps it.
 * @since 0.3.0
 */
export function readGameNames(
  read: (appId: number) => Promise<string | undefined>,
  onError: (error: unknown) => void,
): GameNames {
  // The last one drawn is at the end.
  const games = new Map<number, Game>();
  const arrived = createStore({ count: 0 });
  const tell = tellerOf(onError);
  let queue: Game[] = [];
  let asked = 0;
  // A read cannot be taken back: these may still be open in the client.
  let unanswered = 0;
  let namelessUntil = 0;
  const namelessEnd = () => systemClock.mono() + NAMELESS;

  const drawAgain = drawnTogether(() => arrived.set({ count: arrived.get().count + 1 }));
  const release = (game: Game) => {
    if (!game.isHeld) return;
    game.isHeld = false;
    drawAgain();
  };
  const leaveUntil = (game: Game, dueAt: number) => {
    game.dueAt = dueAt;
    release(game);
  };
  const take = (game: Game, name: string | undefined) => {
    if (game.name) return;
    if (!name) return leaveUntil(game, namelessEnd());
    game.name = name;
    unanswered = 0;
    queue = queue.filter((other) => other !== game);
    drawAgain();
  };
  const dueAfter = (error: unknown) => {
    if (error !== NO_ANSWER) return 0;
    unanswered++;
    namelessUntil = namelessEnd();
    return namelessUntil;
  };
  const fail = (game: Game, error: unknown) => {
    const dueAt = dueAfter(error);
    if (game.name) return;
    leaveUntil(game, dueAt);
    tell(error);
  };

  let may = () => false;
  const hasRoom = () =>
    unanswered < AT_ONCE ? asked < AT_ONCE : asked === 0 && systemClock.mono() >= namelessUntil;
  const next = () => (hasRoom() && may() ? queue.shift() : undefined);
  const readOn = async () => {
    const reads: Promise<void>[] = [];
    for (let game = next(); game; game = next()) reads.push(ask(game));
    await Promise.all(reads);
  };
  const ask = async (game: Game) => {
    asked++;
    game.isAsked = true;
    try {
      await withDeadline(read(game.appId).then((name) => take(game, name)));
    } catch (error) {
      fail(game, error);
    }
    asked--;
    game.isAsked = false;
    await readOn();
  };

  const first = (appId: number): Game => {
    const game: Game = { appId, isHeld: true, isAsked: false, dueAt: 0 };
    void ask(game);
    systemScheduler.setTimeout(() => release(game), HOLD);
    return game;
  };
  const names = (appId: number) => {
    const game = games.get(appId) ?? first(appId);
    games.delete(appId);
    games.set(appId, game);
    return game.name ?? (game.isHeld ? null : undefined);
  };
  const isDue = (game: Game) => !game.name && !game.isAsked && game.dueAt <= systemClock.mono();
  // The longest due first, so none is left behind, and among those the last one drawn.
  const retry = (allowed: () => boolean) => {
    may = allowed;
    queue = [...games.values()].filter(isDue).reverse();
    queue.sort((a, b) => a.dueAt - b.dueAt);
    return readOn();
  };
  return Object.assign(names, { arrived, retry });
}
